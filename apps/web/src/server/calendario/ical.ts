/**
 * Leitura e escrita de calendários iCal (RFC 5545), só no que a troca com o
 * Airbnb usa: eventos de dia inteiro com início, fim (exclusivo), UID e
 * resumo. Funções puras — sem rede e sem banco — para serem testadas à parte.
 */

export type EventoExterno = {
  uid: string;
  /** Primeira noite ocupada (YYYY-MM-DD). */
  inicio: string;
  /** Dia da saída: a noite deste dia NÃO está ocupada (DTEND exclusivo). */
  fim: string;
  resumo: string;
  /** "Reserved" no Airbnb é hóspede; "Not available" é bloqueio. */
  tipo: 'RESERVA' | 'BLOQUEIO';
};

/** Linhas dobradas (continuação começa com espaço ou tab) voltam a ser uma. */
function desdobrar(texto: string): string[] {
  return texto.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

/** "20261230", "20261230T150000Z" ou "2026-12-30" → "2026-12-30". */
function dataDe(valor: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(valor.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function desescapar(valor: string): string {
  return valor.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

export function ehBloqueio(resumo: string): boolean {
  return /not available|indispon|blocked|bloquead/i.test(resumo);
}

export function lerIcal(texto: string): EventoExterno[] {
  if (!/BEGIN:VCALENDAR/i.test(texto)) throw new Error('ICAL_INVALIDO');
  const eventos: EventoExterno[] = [];
  let atual: Record<string, string> | null = null;
  for (const linha of desdobrar(texto)) {
    if (/^BEGIN:VEVENT/i.test(linha)) {
      atual = {};
      continue;
    }
    if (/^END:VEVENT/i.test(linha)) {
      if (atual) {
        const inicio = atual.DTSTART ? dataDe(atual.DTSTART) : null;
        let fim = atual.DTEND ? dataDe(atual.DTEND) : null;
        // Sem DTEND, evento de dia inteiro vale uma noite.
        if (inicio && !fim) fim = somarDias(inicio, 1);
        if (inicio && fim && fim > inicio) {
          const resumo = desescapar(atual.SUMMARY ?? '');
          eventos.push({
            uid: (atual.UID ?? `${inicio}-${fim}`).slice(0, 255),
            inicio,
            fim,
            resumo: resumo.slice(0, 120),
            tipo: ehBloqueio(resumo) ? 'BLOQUEIO' : 'RESERVA'
          });
        }
      }
      atual = null;
      continue;
    }
    if (!atual) continue;
    const doisPontos = linha.indexOf(':');
    if (doisPontos < 0) continue;
    // "DTSTART;VALUE=DATE" → "DTSTART"
    const nome = linha.slice(0, doisPontos).split(';')[0]!.toUpperCase();
    atual[nome] = linha.slice(doisPontos + 1);
  }
  return eventos;
}

export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function noites(inicio: string, fim: string): number {
  return Math.round((Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86_400_000);
}

/**
 * O que entra no calendário do site.
 *
 * - Eventos que já terminaram ficam de fora.
 * - O Airbnb fecha as datas além da "janela de disponibilidade" do anúncio
 *   (ex.: tudo depois de 6 meses) com um bloqueio longo que vai até o fim do
 *   calendário. Isso é configuração do Airbnb, não ocupação: importar fecharia
 *   o site inteiro para o futuro. Esse bloqueio final, longo (60+ noites) e
 *   que termina junto com o calendário, é ignorado.
 */
export function eventosParaImportar(eventos: EventoExterno[], hoje: string): EventoExterno[] {
  const futuros = eventos.filter((e) => e.fim > hoje);
  const ultimoFim = futuros.reduce((max, e) => (e.fim > max ? e.fim : max), '');
  return futuros.filter(
    (e) => !(e.tipo === 'BLOQUEIO' && e.fim === ultimoFim && noites(e.inicio, e.fim) >= 60 && e.inicio > hoje)
  );
}

function escapar(valor: string): string {
  return valor.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function dataIcal(data: string): string {
  return data.replace(/-/g, '');
}

function carimbo(agora: Date): string {
  return agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Linhas com mais de 75 octetos são dobradas, como pede a RFC. */
function dobrar(linha: string): string {
  const partes: string[] = [];
  let resto = linha;
  while (Buffer.byteLength(resto, 'utf8') > 75) {
    let corte = 75;
    while (Buffer.byteLength(resto.slice(0, corte), 'utf8') > 75) corte--;
    partes.push(resto.slice(0, corte));
    resto = ' ' + resto.slice(corte);
  }
  partes.push(resto);
  return partes.join('\r\n');
}

export type EventoDoSite = { uid: string; inicio: string; fim: string; resumo: string };

/** Calendário do site para o Airbnb ler. Sem dados de hóspede. */
export function gerarIcal(nome: string, eventos: EventoDoSite[], agora = new Date()): string {
  const linhas = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Apt Carneiros//Calendario do site//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapar(nome)}`
  ];
  for (const e of eventos) {
    linhas.push(
      'BEGIN:VEVENT',
      `UID:${escapar(e.uid)}`,
      `DTSTAMP:${carimbo(agora)}`,
      `DTSTART;VALUE=DATE:${dataIcal(e.inicio)}`,
      `DTEND;VALUE=DATE:${dataIcal(e.fim)}`,
      `SUMMARY:${escapar(e.resumo)}`,
      'TRANSP:OPAQUE',
      'END:VEVENT'
    );
  }
  linhas.push('END:VCALENDAR');
  return linhas.map(dobrar).join('\r\n') + '\r\n';
}

/**
 * Só aceita o link de exportação do próprio Airbnb (https, domínio airbnb.*,
 * caminho /calendar/ical/<anúncio>.ics). Impede que o painel vire uma forma
 * de o servidor buscar endereços quaisquer.
 */
export function validarUrlAirbnb(bruta: string): { url: string; anuncio: string; final: string } {
  let u: URL;
  try {
    u = new URL(bruta.trim());
  } catch {
    throw new Error('ICAL_URL_INVALIDA');
  }
  const caminho = /^\/calendar\/ical\/(\d{3,25})\.ics$/.exec(u.pathname);
  if (u.protocol !== 'https:' || !ehHostAirbnb(u.hostname) || !caminho || u.username || u.password || u.port) {
    throw new Error('ICAL_URL_INVALIDA');
  }
  const token = u.searchParams.get('t') ?? '';
  return { url: u.toString(), anuncio: caminho[1]!, final: token.length > 8 ? `…${token.slice(-4)}` : '…' };
}

export function ehHostAirbnb(host: string): boolean {
  return /^(www\.)?airbnb\.(com|com\.br|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i.test(host);
}
