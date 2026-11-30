import { secretMatches } from '@/server/auth';
import { calendarioDoSite } from '@/server/calendario/airbnb';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Calendário de um espaço em iCal, para o Airbnb importar:
 * /api/calendario/<espaço>.ics?token=<token do painel>.
 * Sem o token certo, responde como se o endereço não existisse.
 */
export async function GET(request: Request, ctx: { params: Promise<{ arquivo: string }> }) {
  const naoExiste = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const { arquivo } = await ctx.params;
  const slug = /^([a-z0-9-]{1,180})\.ics$/.exec(arquivo)?.[1];
  const token = new URL(request.url).searchParams.get('token') ?? '';
  if (!slug || token.length < 32) return naoExiste();

  const calendario = await calendarioDoSite(slug);
  if (!calendario || !secretMatches(calendario.token, token)) return naoExiste();

  return new Response(calendario.ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `inline; filename="${slug}.ics"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex'
    }
  });
}
