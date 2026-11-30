import { describe, expect, it } from 'vitest';
import { eventosParaImportar, gerarIcal, lerIcal, validarUrlAirbnb } from './ical';

// Formato real do Airbnb (UIDs e descrição trocados por fictícios).
const AIRBNB = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN',
  'CALSCALE:GREGORIAN',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'DTEND;VALUE=DATE:20261231',
  'DTSTART;VALUE=DATE:20261230',
  'UID:1418fb94e984-aaaa@airbnb.com',
  'DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/de',
  ' tails/HMXXXX\\nPhone Number (Last 4 Digits): 0000',
  'SUMMARY:Reserved',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTEND;VALUE=DATE:20261201',
  'DTSTART;VALUE=DATE:20261130',
  'UID:bbbb@airbnb.com',
  'SUMMARY:Airbnb (Not available)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTEND;VALUE=DATE:20270104',
  'DTSTART;VALUE=DATE:20261231',
  'UID:cccc@airbnb.com',
  'SUMMARY:Airbnb (Not available)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'DTEND;VALUE=DATE:20271201',
  'DTSTART;VALUE=DATE:20270529',
  'UID:dddd@airbnb.com',
  'SUMMARY:Airbnb (Not available)',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

describe('lerIcal', () => {
  it('lê reservas e bloqueios do Airbnb com datas de dia inteiro', () => {
    const eventos = lerIcal(AIRBNB);
    expect(eventos).toHaveLength(4);
    expect(eventos[0]).toEqual({
      uid: '1418fb94e984-aaaa@airbnb.com',
      inicio: '2026-12-30',
      fim: '2026-12-31',
      resumo: 'Reserved',
      tipo: 'RESERVA'
    });
    expect(eventos[1]!.tipo).toBe('BLOQUEIO');
  });

  it('recusa o que não é calendário (ex.: página de login)', () => {
    expect(() => lerIcal('<html>Entrar</html>')).toThrow('ICAL_INVALIDO');
  });

  it('evento sem DTEND vale uma noite', () => {
    const e = lerIcal('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270110\nSUMMARY:Reserved\nEND:VEVENT\nEND:VCALENDAR');
    expect(e[0]).toMatchObject({ inicio: '2027-01-10', fim: '2027-01-11' });
  });
});

describe('eventosParaImportar', () => {
  it('ignora o passado e o bloqueio da janela de disponibilidade do Airbnb', () => {
    const escolhidos = eventosParaImportar(lerIcal(AIRBNB), '2026-11-30');
    expect(escolhidos.map((e) => e.uid)).toEqual(['1418fb94e984-aaaa@airbnb.com', 'bbbb@airbnb.com', 'cccc@airbnb.com']);
  });

  it('mantém bloqueio longo que não é o último do calendário', () => {
    const eventos = lerIcal(AIRBNB).concat({
      uid: 'eeee',
      inicio: '2027-12-01',
      fim: '2027-12-03',
      resumo: 'Reserved',
      tipo: 'RESERVA'
    });
    expect(eventosParaImportar(eventos, '2026-11-30').map((e) => e.uid)).toContain('dddd@airbnb.com');
  });
});

describe('gerarIcal', () => {
  it('gera eventos de dia inteiro com CRLF e escapa o texto', () => {
    const ics = gerarIcal('Flat; Carneiros', [{ uid: 'x@site', inicio: '2027-01-02', fim: '2027-01-05', resumo: 'Reservado, site' }], new Date('2026-11-30T12:00:00Z'));
    expect(ics).toContain('X-WR-CALNAME:Flat\\; Carneiros\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270102\r\nDTEND;VALUE=DATE:20270105\r\n');
    expect(ics).toContain('SUMMARY:Reservado\\, site');
    expect(ics).toContain('DTSTAMP:20261130T120000Z');
    // O que o site gera, o próprio leitor entende.
    expect(lerIcal(ics)[0]).toMatchObject({ inicio: '2027-01-02', fim: '2027-01-05', tipo: 'RESERVA' });
  });
});

describe('validarUrlAirbnb', () => {
  it('aceita o link iCal do Airbnb e guarda só o final do token para exibir', () => {
    const r = validarUrlAirbnb(' https://www.airbnb.com/calendar/ical/31758243.ics?t=abcdef0123456789&locale=pt ');
    expect(r.anuncio).toBe('31758243');
    expect(r.final).toBe('…6789');
  });
  it('aceita domínio do Brasil', () => {
    expect(validarUrlAirbnb('https://www.airbnb.com.br/calendar/ical/1826499872362012172.ics?t=x').anuncio).toBe('1826499872362012172');
  });
  it.each([
    'http://www.airbnb.com/calendar/ical/1.ics',
    'https://airbnb.com.evil.io/calendar/ical/31758243.ics',
    'https://www.airbnb.com/rooms/31758243',
    'https://user:pw@www.airbnb.com/calendar/ical/31758243.ics',
    'https://www.airbnb.com:8443/calendar/ical/31758243.ics',
    'https://169.254.169.254/calendar/ical/31758243.ics',
    'não é url'
  ])('recusa %s', (url) => {
    expect(() => validarUrlAirbnb(url)).toThrow('ICAL_URL_INVALIDA');
  });
});
