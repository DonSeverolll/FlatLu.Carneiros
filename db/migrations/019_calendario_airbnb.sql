-- 019_calendario_airbnb.sql
-- Calendário sincronizado com o Airbnb, nos dois sentidos, por iCal.
--
-- Entrada: o link iCal de cada anúncio do Airbnb fica cifrado em
-- `calendarios_externos` (ele carrega um token na própria URL). As reservas e
-- os bloqueios de lá viram bloqueios `AIRBNB` em `inventory_blocks` e saem do
-- calendário do site — a mesma restrição de exclusão que impede overbooking
-- entre reservas do site passa a valer contra o Airbnb.
--
-- Saída: cada espaço ganha `ical_token`, que autentica o link
-- /api/calendario/<espaco>.ics que se cola no Airbnb para ele ler as
-- reservas e os bloqueios do site. Trocar o token invalida o link antigo.

ALTER TYPE inventory_source ADD VALUE IF NOT EXISTS 'AIRBNB';

-- Identificação do evento de origem, para o painel mostrar de onde veio.
ALTER TABLE inventory_blocks
    ADD COLUMN IF NOT EXISTS externo_uid VARCHAR(255),
    ADD COLUMN IF NOT EXISTS externo_tipo VARCHAR(16);

ALTER TABLE inventory_blocks DROP CONSTRAINT IF EXISTS inventory_blocks_externo_tipo_valido;
ALTER TABLE inventory_blocks ADD CONSTRAINT inventory_blocks_externo_tipo_valido
    CHECK (externo_tipo IS NULL OR externo_tipo IN ('RESERVA', 'BLOQUEIO'));

CREATE TABLE IF NOT EXISTS calendarios_externos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    provedor VARCHAR(16) NOT NULL DEFAULT 'AIRBNB',
    /* URL iCal cifrada (AES-256-GCM, ver integracoes/cripto.ts). */
    url_cifrada TEXT NOT NULL,
    /* Final do token da URL, para o painel reconhecer o link sem mostrá-lo. */
    url_final VARCHAR(16),
    anuncio VARCHAR(40),
    /* Trava curta para dois pedidos não baixarem o mesmo calendário juntos. */
    sincronizando_desde TIMESTAMPTZ,
    ultimo_sync_em TIMESTAMPTZ,
    ultimo_ok BOOLEAN,
    ultimo_erro VARCHAR(300),
    reservas INTEGER NOT NULL DEFAULT 0,
    bloqueios INTEGER NOT NULL DEFAULT 0,
    /* Noites reservadas no Airbnb que já estavam vendidas no site. */
    conflitos JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT calendarios_externos_provedor_valido CHECK (provedor IN ('AIRBNB')),
    CONSTRAINT calendarios_externos_um_por_espaco UNIQUE (property_id, provedor)
);

ALTER TABLE calendarios_externos ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON public.calendarios_externos FROM anon, authenticated;
    END IF;
END $$;

-- Token do link de exportação: 64 caracteres hexadecimais aleatórios.
ALTER TABLE properties ADD COLUMN IF NOT EXISTS ical_token VARCHAR(64);
UPDATE properties
   SET ical_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
 WHERE ical_token IS NULL;
ALTER TABLE properties ALTER COLUMN ical_token SET NOT NULL;
ALTER TABLE properties ALTER COLUMN ical_token
    SET DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
