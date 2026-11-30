import { z } from 'zod';
import { requireFerramenta } from '@/server/acesso';
import { definirLinkAirbnb, novoLinkDeExportacao, sincronizarEspaco, statusAirbnb } from '@/server/calendario/airbnb';
import { assertSameOrigin, handle, json, parseBody } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const params = z.object({ propertyId: z.string().uuid() });

/** Situação da ligação com o Airbnb e o link para colar lá. */
export async function GET(_request: Request, ctx: { params: Promise<{ propertyId: string }> }) {
  return handle(async () => {
    await requireFerramenta('menu');
    const { propertyId } = params.parse(await ctx.params);
    return json({ status: await statusAirbnb(propertyId) });
  });
}

/** Grava o link iCal do Airbnb (ou `null` para desconectar). */
export async function PUT(request: Request, ctx: { params: Promise<{ propertyId: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    const session = await requireFerramenta('menu');
    const { propertyId } = params.parse(await ctx.params);
    const { url } = await parseBody(request, z.object({ url: z.string().trim().min(10).max(600).nullable() }));
    return json({ status: await definirLinkAirbnb(propertyId, url, session.id) });
  });
}

/** `sincronizar` agora ou gerar `novo-link` de exportação. */
export async function POST(request: Request, ctx: { params: Promise<{ propertyId: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    const session = await requireFerramenta('menu');
    const { propertyId } = params.parse(await ctx.params);
    const { acao } = await parseBody(request, z.object({ acao: z.enum(['sincronizar', 'novo-link']) }));
    if (acao === 'novo-link') return json({ status: await novoLinkDeExportacao(propertyId, session.id) });
    return json({ status: (await sincronizarEspaco(propertyId)) ?? (await statusAirbnb(propertyId)) });
  });
}
