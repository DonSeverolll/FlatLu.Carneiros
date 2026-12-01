import { describe, expect, it } from 'vitest';
import { horariosSchema } from './horarios';

const id = '8fd77f9c-0a10-4b8f-8ea7-afa0681bf90c';

describe('horariosSchema', () => {
  it('aceita horários HH:MM com a entrada terminando depois de começar', () => {
    const r = horariosSchema.parse({ horarios: [{ propertyId: id, checkIn: '14:00', checkInUntil: '20:00', checkOut: '11:00' }] });
    expect(r.horarios[0]).toEqual({ propertyId: id, checkIn: '14:00', checkInUntil: '20:00', checkOut: '11:00' });
  });

  it('aceita entrada com início e fim no mesmo horário', () => {
    expect(horariosSchema.safeParse({ horarios: [{ propertyId: id, checkIn: '15:00', checkInUntil: '15:00', checkOut: '12:00' }] }).success).toBe(true);
  });

  it('recusa fim da entrada antes do início', () => {
    const r = horariosSchema.safeParse({ horarios: [{ propertyId: id, checkIn: '15:00', checkInUntil: '14:00', checkOut: '11:00' }] });
    expect(r.success).toBe(false);
  });

  it.each(['24:00', '9:00', '09:60', '09h00', ''])('recusa horário inválido %s', (valor) => {
    const r = horariosSchema.safeParse({ horarios: [{ propertyId: id, checkIn: valor, checkInUntil: '20:00', checkOut: '11:00' }] });
    expect(r.success).toBe(false);
  });

  it('recusa lista vazia e campos extras', () => {
    expect(horariosSchema.safeParse({ horarios: [] }).success).toBe(false);
    expect(
      horariosSchema.safeParse({ horarios: [{ propertyId: id, checkIn: '14:00', checkInUntil: '20:00', checkOut: '11:00', x: 1 }] }).success
    ).toBe(false);
  });
});
