import { z } from 'zod';
import { transaction } from './db';
import { badRequest } from './errors';

/**
 * Horários de check-in e check-out de todos os espaços, salvos juntos.
 *
 * Cada espaço tem três horários: a partir de quando pode entrar, até quando
 * pode entrar e até quando precisa sair. Eles aparecem na vitrine, nas
 * perguntas frequentes, no contrato, no atendimento por IA e na agenda. O
 * estoque é contado por noite (ver 007), então mudar o horário não mexe em
 * nenhuma data já reservada.
 */

const hora = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use o formato HH:MM');

export const horarioSchema = z
  .object({
    propertyId: z.string().uuid(),
    checkIn: hora,
    checkInUntil: hora,
    checkOut: hora
  })
  .strict()
  .refine((h) => h.checkInUntil >= h.checkIn, {
    message: 'A entrada vai até um horário depois do início',
    path: ['checkInUntil']
  });

export const horariosSchema = z.object({ horarios: z.array(horarioSchema).min(1).max(20) }).strict();

export type Horario = z.infer<typeof horarioSchema>;

const hhmm = (valor: string) => valor.slice(0, 5);

export async function salvarHorarios(horarios: Horario[], adminId: string) {
  const ids = new Set(horarios.map((h) => h.propertyId));
  if (ids.size !== horarios.length) throw badRequest('ESPACO_REPETIDO');

  return transaction(async (client) => {
    const salvos: { id: string; nome: string; checkIn: string; checkInUntil: string; checkOut: string }[] = [];
    for (const h of horarios) {
      const antes = await client.query<{ name: string; ci: string; ciu: string; co: string }>(
        `SELECT COALESCE(short_name, name) AS name, check_in_time::text AS ci,
                check_in_until::text AS ciu, check_out_time::text AS co
           FROM properties WHERE id = $1 AND active = true FOR UPDATE`,
        [h.propertyId]
      );
      const atual = antes.rows[0];
      if (!atual) throw badRequest('PROPERTY_NOT_FOUND');
      // A ordem importa por causa de CHECK (check_in_until >= check_in_time):
      // as duas colunas mudam no mesmo UPDATE, então a regra vale para o par novo.
      await client.query(
        `UPDATE properties
            SET check_in_time = $2::time, check_in_until = $3::time, check_out_time = $4::time, updated_at = now()
          WHERE id = $1`,
        [h.propertyId, h.checkIn, h.checkInUntil, h.checkOut]
      );
      const mudou =
        hhmm(atual.ci) !== h.checkIn || hhmm(atual.ciu) !== h.checkInUntil || hhmm(atual.co) !== h.checkOut;
      if (mudou) {
        await client.query(
          `INSERT INTO audit_events (actor_user_id, entity_type, entity_id, event_type, metadata)
           VALUES ($1, 'PROPERTY', $2, 'HORARIOS_ALTERADOS', $3)`,
          [
            adminId,
            h.propertyId,
            JSON.stringify({
              espaco: atual.name,
              antes: { checkIn: hhmm(atual.ci), checkInAte: hhmm(atual.ciu), checkOut: hhmm(atual.co) },
              depois: { checkIn: h.checkIn, checkInAte: h.checkInUntil, checkOut: h.checkOut }
            })
          ]
        );
      }
      salvos.push({ id: h.propertyId, nome: atual.name, checkIn: h.checkIn, checkInUntil: h.checkInUntil, checkOut: h.checkOut });
    }
    return salvos;
  });
}
