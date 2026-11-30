import type { Metadata } from 'next';
import Link from 'next/link';
import BookingWidget from './BookingWidget';
import CatalogoEspacos from './CatalogoEspacos';
import JsonLd from './JsonLd';
import { Perguntas, SiteFooter } from './SiteChrome';
import Abertura, { SCRIPT_ABERTURA } from './Abertura';
import Mergulho from './Mergulho';
import CaminhoDoMar from './CaminhoDoMar';
import CarrosselMarcas from './CarrosselMarcas';
import { LOGOS_MARCAS } from '@/lib/logosMarcas';
import { PAGINA_ALUGUEL, PAGINA_GUIA, caminhoDoEspaco, perguntasFrequentes, precoAPartirDe } from '@/server/seo/conteudo';
import { jsonLdLista, jsonLdPerguntas, jsonLdSite } from '@/server/seo/jsonld';
import { carregarCatalogo, carregarVitrine } from '@/server/seo/vitrine';
import { registrarVisitaDoGoogle } from '@/server/seo/painel';
import { FOTOS_MERGULHO, urlFoto } from '@/lib/mergulho';

export const dynamic = 'force-dynamic';

/**
 * Fotos que a casa da abertura espera antes de sair: todas as do mergulho em
 * 512 px e as duas primeiras em 1024 px, para a primeira tela já abrir nítida.
 */
const FOTOS_ABERTURA = [
  ...FOTOS_MERGULHO.map((f) => urlFoto(f, 512)),
  ...FOTOS_MERGULHO.slice(0, 2).map((f) => urlFoto(f, 1024))
];

/**
 * A vitrine é um Server Component: o calendário das três unidades vem direto da
 * camada de servidor, sem roundtrip HTTP para a própria aplicação. Se o banco
 * estiver indisponível, a página continua no ar em modo degradado — apresentar
 * os espaços não depende da infraestrutura de reservas.
 */
export async function generateMetadata(): Promise<Metadata> {
  // A foto de capa vira a imagem do link compartilhado (WhatsApp, Instagram).
  const catalogo = await carregarCatalogo();
  const capa = catalogo.espacos[0]?.fotos.find((f) => f.capa && f.tipo === 'IMAGE');
  return {
    alternates: { canonical: '/' },
    ...(capa
      ? { openGraph: { images: [{ url: capa.url, alt: capa.descricao ?? 'Flat para alugar na Praia dos Carneiros' }] } }
      : {})
  };
}

export default async function HomePage() {
  const [{ calendar, error, catalogo }] = await Promise.all([carregarVitrine(), registrarVisitaDoGoogle('/')]);
  const perguntas = perguntasFrequentes(calendar?.units ?? []);
  // Agrupa por endereço: dois locais, três espaços.
  const locations = new Map<string, { url: string | null; units: string[] }>();
  for (const unit of calendar?.units ?? []) {
    const key = unit.locationName ?? 'Localização a confirmar';
    const entry = locations.get(key) ?? { url: unit.locationUrl, units: [] };
    entry.units.push(unit.shortName);
    locations.set(key, entry);
  }

  return (
    <>
      {/* Antes de qualquer coisa aparecer: decide se a casa é construída. */}
      <script dangerouslySetInnerHTML={{ __html: SCRIPT_ABERTURA }} />
      <Abertura imagens={FOTOS_ABERTURA} />
    <main>
      <JsonLd
        data={[jsonLdSite(), calendar ? jsonLdLista(calendar.units) : null, jsonLdPerguntas(perguntas)].filter(Boolean)}
      />
      <Mergulho
        espacos={calendar?.units.length ?? 3}
        nav={
          <nav className="mergulho-nav" aria-label="Principal">
            {catalogo.espacos.length > 0 && <a href="#espacos">Fotos dos espaços</a>}
            <Link href={PAGINA_GUIA}>Guia da praia</Link>
            <a href="#reserva">Consultar datas</a>
          </nav>
        }
        resumo="Flat na Praia de Carneiros e os dois andares da casa em São José da Coroa Grande, cada um com entrada própria."
      />

      <CaminhoDoMar
        checkIn={calendar?.units[0]?.checkInTime.slice(0, 5) ?? null}
        checkOut={calendar?.units[0]?.checkOutTime.slice(0, 5) ?? null}
        espacos={calendar?.units.length ?? 0}
      />

      <section className="details" id="espacos-lista">
        <div>
          <p className="eyebrow">Os espaços</p>
          <h2>Escolha o tamanho da sua turma.</h2>
        </div>
        <div>
          <p>
            Cada espaço tem calendário e tarifa próprios — alugar um não ocupa o outro. Disponibilidade
            real, reserva com sinal por Pix e confirmação transparente.
          </p>

          {calendar ? (
            <dl className="facts stacked">
              {calendar.units.map((unit) => (
                <div key={unit.slug}>
                  <dt>
                    <i className="unit-dot" style={{ background: unit.color }} />{' '}
                    <Link href={caminhoDoEspaco(unit.slug)}>{unit.shortName}</Link>
                  </dt>
                  <dd>
                    até {unit.maxGuests} pessoas
                    {precoAPartirDe(unit) ? ` · a partir de ${precoAPartirDe(unit)}` : ''}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {calendar?.units[0] && (
            <p className="hint schedule">
              <strong>Check-in</strong> a partir das {calendar.units[0].checkInTime.slice(0, 5)} até
              as {calendar.units[0].checkInUntil.slice(0, 5)}. <strong>Check-out</strong>
              {' '}impreterivelmente até as {calendar.units[0].checkOutTime.slice(0, 5)}.
            </p>
          )}

          <div className="amenities">
            {[...locations].map(([name, entry]) => (
              <span key={name}>
                {entry.url ? (
                  <a href={entry.url} rel="noreferrer" target="_blank">
                    {name}
                  </a>
                ) : (
                  name
                )}
                {` · ${entry.units.join(', ')}`}
              </span>
            ))}
          </div>
        </div>
      </section>

      <CatalogoEspacos conta={catalogo.conta} espacos={catalogo.espacos} />

      <section className="booking-section" id="reserva">
        {calendar ? (
          <BookingWidget calendar={calendar} />
        ) : (
          <div className="booking-widget">
            <p className="feedback">{error}</p>
            <p>
              Escreva para o anfitrião e reservamos suas datas manualmente enquanto o sistema volta.
            </p>
          </div>
        )}
      </section>

      <Perguntas perguntas={perguntas} />
      <p className="seo-page hint">
        Compare os espaços em <Link href={PAGINA_ALUGUEL}>flat e apartamento para alugar em Carneiros</Link>.
      </p>
      <CarrosselMarcas
        eyebrow="Canais e pagamento"
        id="marcas"
        logos={LOGOS_MARCAS}
        titulo="Fale, reserve e pague como preferir."
      />
      <SiteFooter espacos={calendar?.units ?? []} />
    </main>
    </>
  );
}
