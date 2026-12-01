import { requireFerramenta } from '@/server/acesso';
import { horariosSchema, salvarHorarios } from '@/server/horarios';
import { assertSameOrigin, handle, json, parseBody } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Salva os horários de check-in e check-out de todos os espaços de uma vez. */
export async function PUT(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const session = await requireFerramenta('menu');
    const { horarios } = await parseBody(request, horariosSchema);
    return json({ horarios: await salvarHorarios(horarios, session.id) });
  });
}
