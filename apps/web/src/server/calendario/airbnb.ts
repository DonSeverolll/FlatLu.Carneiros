import { after } from 'next/server';
import { query, transaction, violatedConstraint } from '../db';
import { badRequest, notFound } from '../errors';
import { todayIso } from '../dates';
import { recordAudit } from '../audit';
import { cifrar, decifrar } from '../integracoes/cripto';
import { absoluteUrl } from '@/lib/site';
import { ehHostAirbnb, eventosParaImportar, gerarIcal, lerIcal, validarUrlAirbnb, type EventoDoSite } from './ical';

/**
 * Sincronização do calendário com o Airbnb.
 *
 * Entrada (Airbnb → site): o link iCal do anúncio é baixado e cada reserva ou
 * bloqueio de lá vira um bloqueio `AIRBNB` no estoque do site. A cada
 * sincronização os bloqueios `AIRBNB` do espaço são refeitos do zero, então
 * uma reserva cancelada no Airbnb libera a data aqui. Noites que já estão
 * ocupadas no site ficam com o bloqueio do site (é o caso normal: o Airbnb
 * devolve como "indisponível" o que leu do nosso link).
 *
 * Quando roda: ao abrir o calendário do site (em segundo plano, se a última
 * leitura tem mais de 15 min), antes de criar uma reserva (esperando, se tem
 * mais de 3 min), pelo botão do painel e no cron diário.
 *
 * Saída (site → Airbnb): `/api/calendario/<espaço>.ics?token=…`, com as
 * reservas e bloqueios do site, para colar em "Importar calendário" no Airbnb.
 */

const PROVEDOR = 'AIRBNB';
const contexto = (propertyId: string) => `calendario:airbnb:${propertyId}`;
const LIMITE_BYTES = 2_000_000;

export type StatusAirbnb = {
  configurado: boolean;
  anuncio: string | null;
  urlFinal: string | null;
  ultimoSyncEm: string | null;
  ultimoOk: boolean | null;
  ultimoErro: string | null;
  reservas: number;
  bloqueios: number;
  conflitos: { inicio: string; fim: string; noites: number }[];
  linkExportacao: string;
};

type LinhaConfig = {
  id: string;
  property_id: string;
  url_cifrada: string;
  timezone: string;
  conflitos: unknown;
};

async function baixar(url: string): Promise<string> {
  const resposta = await fetch(url, {
    headers: { 'User-Agent': 'AptCarneiros-Calendario/1.0', Accept: 'text/calendar' },
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store'
  });
  // Redirecionamento só vale se continuar dentro do Airbnb.
  if (!ehHostAirbnb(new URL(resposta.url || url).hostname)) throw new Error('Redirecionado para fora do Airbnb');
  if (resposta.status === 404 || resposta.status === 403) throw new Error('O Airbnb recusou o link (ele pode ter sido trocado lá)');
  if (!resposta.ok) throw new Error(`Airbnb respondeu ${resposta.status}`);
  const texto = await resposta.text();
  if (texto.length > LIMITE_BYTES) throw new Error('Calendário grande demais');
  return texto;
}

/** Baixa e aplica o calendário de um espaço. Devolve null se outro pedido já está sincronizando. */
export async function sincronizarEspaco(propertyId: string): Promise<StatusAirbnb | null> {
  const trava = await query<LinhaConfig>(
    `UPDATE calendarios_externos c SET sincronizando_desde = now()
       FROM properties p
      WHERE c.property_id = $1 AND c.provedor = $2 AND p.id = c.property_id
        AND (c.sincronizando_desde IS NULL OR c.sincronizando_desde < now() - interval '2 minutes')
      RETURNING c.id, c.property_id, c.url_cifrada, p.timezone, c.conflitos`,
    [propertyId, PROVEDOR]
  );
  const config = trava.rows[0];
  if (!config) return null;

  try {
    const texto = await baixar(decifrar(config.url_cifrada, contexto(propertyId)));
    const eventos = eventosParaImportar(lerIcal(texto), todayIso(config.timezone));

    const aplicar = () =>
      transaction(async (client) => {
        await client.query(`DELETE FROM inventory_blocks WHERE property_id = $1 AND source = 'AIRBNB'`, [propertyId]);
        let reservas = 0;
        let bloqueios = 0;
        const conflitos: StatusAirbnb['conflitos'] = [];
        for (const e of eventos) {
          // Só as noites ainda livres, agrupadas em trechos contínuos.
          await client.query(
            `WITH livres AS (
               SELECT d::date AS d
                 FROM generate_series($2::date, $3::date - 1, interval '1 day') AS d
                WHERE NOT EXISTS (
                  SELECT 1 FROM inventory_blocks b
                   WHERE b.property_id = $1 AND b.active AND b.blocked_nights @> d::date)
             ), trechos AS (
               SELECT d, d - (row_number() OVER (ORDER BY d))::int AS grupo FROM livres
             )
             INSERT INTO inventory_blocks (property_id, source, blocked_nights, externo_uid, externo_tipo)
             SELECT $1, 'AIRBNB', daterange(min(d), max(d) + 1, '[)'), $4, $5
               FROM trechos GROUP BY grupo`,
            [propertyId, e.inicio, e.fim, e.uid, e.tipo]
          );
          if (e.tipo === 'RESERVA') {
            reservas++;
            // Reserva do Airbnb em noite que o site já vendeu: overbooking a resolver.
            const vendidas = await client.query<{ noites: number }>(
              `SELECT count(*)::int AS noites
                 FROM generate_series($2::date, $3::date - 1, interval '1 day') AS d
                WHERE EXISTS (
                  SELECT 1 FROM inventory_blocks b
                   WHERE b.property_id = $1 AND b.active AND b.source = 'RESERVATION'
                     AND b.blocked_nights @> d::date)`,
              [propertyId, e.inicio, e.fim]
            );
            const noites = vendidas.rows[0]?.noites ?? 0;
            if (noites > 0) conflitos.push({ inicio: e.inicio, fim: e.fim, noites });
          } else {
            bloqueios++;
          }
        }
        await client.query(
          `UPDATE calendarios_externos
              SET ultimo_sync_em = now(), ultimo_ok = true, ultimo_erro = NULL,
                  reservas = $2, bloqueios = $3, conflitos = $4::jsonb, updated_at = now()
            WHERE id = $1`,
          [config.id, reservas, bloqueios, JSON.stringify(conflitos)]
        );
        return conflitos;
      });

    let conflitos: StatusAirbnb['conflitos'];
    try {
      conflitos = await aplicar();
    } catch (error) {
      // Uma reserva do site entrou no meio: tenta de novo, já vendo ela.
      if (violatedConstraint(error) !== 'inventory_blocks_no_overlap') throw error;
      conflitos = await aplicar();
    }

    if (conflitos.length && JSON.stringify(conflitos) !== JSON.stringify(config.conflitos)) {
      await recordAudit({
        entityType: 'PROPERTY',
        entityId: propertyId,
        eventType: 'AIRBNB_CONFLITO',
        metadata: { conflitos }
      });
    }
  } catch (error) {
    const mensagem = error instanceof Error ? error.message : 'Falha desconhecida';
    console.error('[airbnb] sincronização falhou', propertyId, mensagem);
    await query(
      `UPDATE calendarios_externos SET ultimo_sync_em = now(), ultimo_ok = false, ultimo_erro = $2, updated_at = now()
        WHERE id = $1`,
      [config.id, mensagem.slice(0, 300)]
    );
  } finally {
    await query(`UPDATE calendarios_externos SET sincronizando_desde = NULL WHERE id = $1`, [config.id]);
  }
  return statusAirbnb(propertyId);
}

/** Sincroniza os espaços cuja última leitura passou de `minutos`. */
export async function sincronizarSeAntigo(minutos: number, propertyId?: string): Promise<void> {
  const r = await query<{ property_id: string }>(
    `SELECT property_id FROM calendarios_externos
      WHERE provedor = $1 AND ($2::uuid IS NULL OR property_id = $2)
        AND (ultimo_sync_em IS NULL OR ultimo_sync_em < now() - ($3::int * interval '1 minute'))`,
    [PROVEDOR, propertyId ?? null, minutos]
  );
  for (const { property_id } of r.rows) await sincronizarEspaco(property_id);
}

/**
 * Para quem só lê o calendário: não segura a página esperando o Airbnb.
 * A sincronização roda depois da resposta (ou solta, fora de um pedido).
 */
export function agendarSincronizacao(minutos = 15): void {
  const tarefa = () =>
    sincronizarSeAntigo(minutos).catch((error) => console.error('[airbnb] sincronização em segundo plano', error));
  try {
    after(tarefa);
  } catch {
    void tarefa();
  }
}

/** Antes de vender: espera a leitura se ela tiver mais de alguns minutos. Falha do Airbnb não trava a venda. */
export async function sincronizarAntesDeVender(propertyId: string): Promise<void> {
  try {
    await sincronizarSeAntigo(3, propertyId);
  } catch (error) {
    console.error('[airbnb] sincronização antes da reserva', error);
  }
}

export async function sincronizarTodos() {
  const r = await query<{ property_id: string }>(`SELECT property_id FROM calendarios_externos WHERE provedor = $1`, [PROVEDOR]);
  let ok = 0;
  for (const { property_id } of r.rows) {
    const status = await sincronizarEspaco(property_id);
    if (status?.ultimoOk) ok++;
  }
  return { espacos: r.rowCount ?? 0, ok };
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------

async function espaco(propertyId: string) {
  const r = await query<{ id: string; slug: string; ical_token: string }>(
    `SELECT id, slug, ical_token FROM properties WHERE id = $1`,
    [propertyId]
  );
  const p = r.rows[0];
  if (!p) throw notFound('PROPERTY_NOT_FOUND');
  return p;
}

export function linkDeExportacao(slug: string, token: string): string {
  return absoluteUrl(`/api/calendario/${slug}.ics?token=${token}`);
}

export async function statusAirbnb(propertyId: string): Promise<StatusAirbnb> {
  const p = await espaco(propertyId);
  const r = await query<{
    anuncio: string | null;
    url_final: string | null;
    ultimo_sync_em: string | null;
    ultimo_ok: boolean | null;
    ultimo_erro: string | null;
    reservas: number;
    bloqueios: number;
    conflitos: StatusAirbnb['conflitos'];
  }>(
    `SELECT anuncio, url_final, ultimo_sync_em, ultimo_ok, ultimo_erro, reservas, bloqueios, conflitos
       FROM calendarios_externos WHERE property_id = $1 AND provedor = $2`,
    [propertyId, PROVEDOR]
  );
  const c = r.rows[0];
  return {
    configurado: !!c,
    anuncio: c?.anuncio ?? null,
    urlFinal: c?.url_final ?? null,
    ultimoSyncEm: c?.ultimo_sync_em ?? null,
    ultimoOk: c?.ultimo_ok ?? null,
    ultimoErro: c?.ultimo_erro ?? null,
    reservas: c?.reservas ?? 0,
    bloqueios: c?.bloqueios ?? 0,
    conflitos: c?.conflitos ?? [],
    linkExportacao: linkDeExportacao(p.slug, p.ical_token)
  };
}

/** Grava (ou apaga, com `null`) o link iCal do Airbnb do espaço e já sincroniza. */
export async function definirLinkAirbnb(propertyId: string, bruta: string | null, actorId: string): Promise<StatusAirbnb> {
  await espaco(propertyId);
  if (bruta === null) {
    await transaction(async (client) => {
      await client.query(`DELETE FROM calendarios_externos WHERE property_id = $1 AND provedor = $2`, [propertyId, PROVEDOR]);
      await client.query(`DELETE FROM inventory_blocks WHERE property_id = $1 AND source = 'AIRBNB'`, [propertyId]);
    });
    await recordAudit({ actorUserId: actorId, entityType: 'PROPERTY', entityId: propertyId, eventType: 'AIRBNB_DESCONECTADO' });
    return statusAirbnb(propertyId);
  }

  let link: ReturnType<typeof validarUrlAirbnb>;
  try {
    link = validarUrlAirbnb(bruta);
  } catch {
    throw badRequest('ICAL_URL_INVALIDA');
  }
  // O link precisa funcionar antes de ser gravado.
  try {
    lerIcal(await baixar(link.url));
  } catch {
    throw badRequest('ICAL_NAO_RESPONDE');
  }
  await query(
    `INSERT INTO calendarios_externos (property_id, provedor, url_cifrada, url_final, anuncio)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (property_id, provedor) DO UPDATE
        SET url_cifrada = EXCLUDED.url_cifrada, url_final = EXCLUDED.url_final, anuncio = EXCLUDED.anuncio,
            ultimo_sync_em = NULL, ultimo_ok = NULL, ultimo_erro = NULL, updated_at = now()`,
    [propertyId, PROVEDOR, cifrar(link.url, contexto(propertyId)), link.final, link.anuncio]
  );
  await recordAudit({
    actorUserId: actorId,
    entityType: 'PROPERTY',
    entityId: propertyId,
    eventType: 'AIRBNB_CONECTADO',
    metadata: { anuncio: link.anuncio }
  });
  return (await sincronizarEspaco(propertyId)) ?? statusAirbnb(propertyId);
}

/** Troca o token do link de exportação: o link antigo para de funcionar. */
export async function novoLinkDeExportacao(propertyId: string, actorId: string): Promise<StatusAirbnb> {
  await query(
    `UPDATE properties
        SET ical_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
            updated_at = now()
      WHERE id = $1`,
    [propertyId]
  );
  await recordAudit({ actorUserId: actorId, entityType: 'PROPERTY', entityId: propertyId, eventType: 'AIRBNB_LINK_TROCADO' });
  return statusAirbnb(propertyId);
}

// ---------------------------------------------------------------------------
// Exportação
// ---------------------------------------------------------------------------

/**
 * Calendário do site para o Airbnb: reservas (menos as que ainda esperam o
 * sinal — duram minutos e fechariam o Airbnb por horas) e bloqueios do painel.
 * O que veio do próprio Airbnb não volta para ele. Nada de dado de hóspede.
 */
export async function calendarioDoSite(slug: string): Promise<{ token: string; ics: string } | null> {
  const p = await query<{ id: string; name: string; ical_token: string; timezone: string }>(
    `SELECT id, COALESCE(short_name, name) AS name, ical_token, timezone FROM properties WHERE slug = $1 AND active`,
    [slug]
  );
  const prop = p.rows[0];
  if (!prop) return null;
  const desde = todayIso(prop.timezone);
  const r = await query<{ id: string; inicio: string; fim: string; reserva: boolean }>(
    `SELECT b.id, to_char(lower(b.blocked_nights), 'YYYY-MM-DD') AS inicio,
            to_char(upper(b.blocked_nights), 'YYYY-MM-DD') AS fim,
            b.reservation_id IS NOT NULL AS reserva
       FROM inventory_blocks b
       LEFT JOIN reservations r ON r.id = b.reservation_id
      WHERE b.property_id = $1 AND b.active AND b.source <> 'AIRBNB'
        AND upper(b.blocked_nights) > $2::date - 30
        AND NOT (r.id IS NOT NULL AND r.status = 'PENDING_PAYMENT' AND r.payment_status = 'PENDING')
      ORDER BY lower(b.blocked_nights)`,
    [prop.id, desde]
  );
  const eventos: EventoDoSite[] = r.rows.map((b) => ({
    uid: `${b.id}@apt-carneiros`,
    inicio: b.inicio,
    fim: b.fim,
    resumo: b.reserva ? 'Reservado pelo site' : 'Indisponível'
  }));
  return { token: prop.ical_token, ics: gerarIcal(`${prop.name} — Apt Carneiros`, eventos) };
}
