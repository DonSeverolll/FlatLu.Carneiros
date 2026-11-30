import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDaysIso, todayIso } from '../dates';
import { getPool, query } from '../db';
import { calendarioDoSite, definirLinkAirbnb, sincronizarEspaco, statusAirbnb } from './airbnb';
import { lerIcal } from './ical';

/**
 * Sincronização com o Airbnb contra um banco de verdade, com o Airbnb
 * simulado (fetch trocado). Só roda com E2E_DATABASE_URL apontando para um
 * banco DESCARTÁVEL com as migrações aplicadas:
 *
 *   E2E_DATABASE_URL=postgresql://... DATABASE_URL=$E2E_DATABASE_URL DATABASE_SSL=false \
 *     npx vitest run src/server/calendario/airbnb.db.test.ts
 */
const ativo = Boolean(process.env.E2E_DATABASE_URL);
const ESPACO = 'casa-sao-jose-primeiro-andar';
const URL_FALSA = 'https://www.airbnb.com/calendar/ical/123456789.ics?t=teste0000000000000000000000000000&locale=pt';

const ymd = (iso: string) => iso.replace(/-/g, '');
function ics(eventos: { uid: string; de: string; ate: string; resumo: string }[]) {
  return [
    'BEGIN:VCALENDAR',
    'PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN',
    ...eventos.flatMap((e) => [
      'BEGIN:VEVENT',
      `DTEND;VALUE=DATE:${ymd(e.ate)}`,
      `DTSTART;VALUE=DATE:${ymd(e.de)}`,
      `UID:${e.uid}`,
      `SUMMARY:${e.resumo}`,
      'END:VEVENT'
    ]),
    'END:VCALENDAR'
  ].join('\r\n');
}

describe.skipIf(!ativo)('calendário do Airbnb (banco real, Airbnb simulado)', () => {
  let propertyId = '';
  let atual = '';
  const hoje = todayIso();
  const d = (n: number) => addDaysIso(hoje, n);

  beforeAll(async () => {
    process.env.INTEGRATIONS_ENCRYPTION_KEY ??= 'chave-de-teste-com-mais-de-32-caracteres-ok';
    vi.stubGlobal('fetch', async () => new Response(atual, { status: 200 }));
    const r = await query<{ id: string }>(`SELECT id FROM properties WHERE slug = $1`, [ESPACO]);
    propertyId = r.rows[0]!.id;
    // Manutenção do site nos dias 52–54: o Airbnb não pode sobrescrever.
    await query(
      `INSERT INTO inventory_blocks (property_id, source, blocked_nights) VALUES ($1, 'MAINTENANCE', daterange($2::date, $3::date))`,
      [propertyId, d(52), d(54)]
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await definirLinkAirbnb(propertyId, null, null as unknown as string).catch(() => undefined);
    await query(
      `DELETE FROM inventory_blocks WHERE property_id = $1 AND source = 'MAINTENANCE' AND blocked_nights = daterange($2::date, $3::date)`,
      [propertyId, d(52), d(54)]
    ).catch(() => undefined);
    await getPool().end();
  });

  it('conecta, importa reserva e bloqueio e ignora a janela de disponibilidade', async () => {
    atual = ics([
      { uid: 'r1@airbnb.com', de: d(40), ate: d(43), resumo: 'Reserved' },
      { uid: 'b1@airbnb.com', de: d(50), ate: d(56), resumo: 'Airbnb (Not available)' },
      { uid: 'janela@airbnb.com', de: d(180), ate: d(360), resumo: 'Airbnb (Not available)' }
    ]);
    const status = await definirLinkAirbnb(propertyId, URL_FALSA, null as unknown as string);
    expect(status).toMatchObject({ configurado: true, anuncio: '123456789', ultimoOk: true, reservas: 1, bloqueios: 1 });

    const blocos = await query<{ ini: string; fim: string; tipo: string }>(
      `SELECT to_char(lower(blocked_nights), 'YYYY-MM-DD') ini, to_char(upper(blocked_nights), 'YYYY-MM-DD') fim, externo_tipo tipo
         FROM inventory_blocks WHERE property_id = $1 AND source = 'AIRBNB' ORDER BY lower(blocked_nights)`,
      [propertyId]
    );
    // O bloqueio 50–56 contorna a manutenção 52–54 do site; a janela (180+) fica de fora.
    expect(blocos.rows).toEqual([
      { ini: d(40), fim: d(43), tipo: 'RESERVA' },
      { ini: d(50), fim: d(52), tipo: 'BLOQUEIO' },
      { ini: d(54), fim: d(56), tipo: 'BLOQUEIO' }
    ]);
  });

  it('reserva cancelada no Airbnb libera a data no site', async () => {
    atual = ics([{ uid: 'b1@airbnb.com', de: d(50), ate: d(56), resumo: 'Airbnb (Not available)' }]);
    await sincronizarEspaco(propertyId);
    const r = await query<{ n: number }>(
      `SELECT count(*)::int n FROM inventory_blocks WHERE property_id = $1 AND source = 'AIRBNB' AND blocked_nights && daterange($2::date, $3::date)`,
      [propertyId, d(40), d(43)]
    );
    expect(r.rows[0]!.n).toBe(0);
  });

  it('link fora do ar não apaga o que já foi importado', async () => {
    vi.stubGlobal('fetch', async () => new Response('erro', { status: 500 }));
    const status = (await sincronizarEspaco(propertyId))!;
    expect(status.ultimoOk).toBe(false);
    expect(status.bloqueios).toBe(1);
    vi.stubGlobal('fetch', async () => new Response(atual, { status: 200 }));
  });

  it('o link do site para o Airbnb traz os bloqueios do site e não devolve os do Airbnb', async () => {
    const cal = (await calendarioDoSite(ESPACO))!;
    const eventos = lerIcal(cal.ics);
    expect(eventos.some((e) => e.inicio === d(52) && e.fim === d(54) && e.resumo === 'Indisponível')).toBe(true);
    expect(eventos.some((e) => e.inicio === d(50))).toBe(false);
    expect((await statusAirbnb(propertyId)).linkExportacao).toContain(`/api/calendario/${ESPACO}.ics?token=${cal.token}`);
  });
});
