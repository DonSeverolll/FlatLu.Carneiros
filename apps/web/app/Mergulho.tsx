'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Assinatura from './Assinatura';
import { CAPITULOS, FOTOS_MERGULHO, capituloDaFoto, urlFoto } from '@/lib/mergulho';
import { criarMotor, type Motor } from '@/lib/mergulhoMotor';

const ULTIMA = FOTOS_MERGULHO.length - 1;
/** Tempo do título saindo antes do novo entrar (ms). */
const TROCA_MS = 820;

type Props = {
  /** Navegação do site, desenhada por cima da foto. */
  nav: ReactNode;
  espacos: number;
  resumo: string;
};

/**
 * Abertura da página inicial: um mergulho sem cortes do jardim de uma casa de
 * praia até o mar aberto, guiado pela rolagem. A faixa é alta e a foto fica
 * presa na tela enquanto a pessoa rola; no fim, a página segue normal.
 * Inspirado no AERIS Sky Homes, com as fotos de mar daquele anel (ilustrativas).
 */
export default function Mergulho({ nav, espacos, resumo }: Props) {
  const faixa = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [foto, setFoto] = useState(0);
  const [capitulo, setCapitulo] = useState(0);
  const [fase, setFase] = useState<'dentro' | 'saindo' | 'entrando'>('dentro');
  const [rolou, setRolou] = useState(false);
  const [semWebgl, setSemWebgl] = useState(false);
  const capituloAlvo = capituloDaFoto(foto);

  // Troca de capítulo: as linhas sobem e somem; 0,82 s depois as novas sobem.
  useEffect(() => {
    if (capituloAlvo === capitulo) return;
    setFase('saindo');
    const r1 = window.setTimeout(() => {
      setCapitulo(capituloAlvo);
      setFase('entrando');
    }, TROCA_MS);
    const r2 = window.setTimeout(() => setFase('dentro'), TROCA_MS + 900);
    return () => {
      window.clearTimeout(r1);
      window.clearTimeout(r2);
    };
  }, [capituloAlvo, capitulo]);

  useEffect(() => {
    const el = faixa.current;
    const tela = canvas.current;
    if (!el || !tela) return;
    const menosMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let motor: Motor | null = null;
    try {
      motor = criarMotor(tela, { ondas: !menosMovimento, aoCarregar: () => undefined });
    } catch {
      motor = null;
    }
    if (!motor) setSemWebgl(true);

    let T = 0;
    let visivel = true;
    let quadro = 0;
    let ultimo = performance.now();
    let fotoAtual = -1;

    const alvo = (agora: number) => {
      const r = el.getBoundingClientRect();
      const percurso = r.height - window.innerHeight;
      const p = percurso > 0 ? Math.min(1, Math.max(0, -r.top / percurso)) : 0;
      // Parado no topo, a foto respira devagar para mostrar que se move.
      const respiro = p === 0 && !menosMovimento ? 0.09 * (1 - Math.cos(agora / 1000 * 0.32)) : 0;
      return p * ULTIMA + respiro;
    };

    const passo = (agora: number) => {
      quadro = 0;
      const dt = Math.min(0.1, (agora - ultimo) / 1000);
      ultimo = agora;
      const destino = alvo(agora);
      T = menosMovimento ? destino : T + (destino - T) * (1 - Math.exp(-dt * 7));
      motor?.desenhar(T, agora / 1000);
      const dominante = Math.min(ULTIMA, Math.floor(T + 0.2));
      if (dominante !== fotoAtual) {
        fotoAtual = dominante;
        setFoto(dominante);
      }
      if (visivel) quadro = requestAnimationFrame(passo);
    };

    const observador = new IntersectionObserver(([e]) => {
      visivel = !!e?.isIntersecting;
      if (visivel && !quadro) {
        ultimo = performance.now();
        quadro = requestAnimationFrame(passo);
      }
    });
    observador.observe(el);
    const aoRedimensionar = () => motor?.redimensionar();
    const aoRolar = () => {
      if (window.scrollY > 30) setRolou(true);
    };
    window.addEventListener('resize', aoRedimensionar);
    window.addEventListener('scroll', aoRolar, { passive: true });
    quadro = requestAnimationFrame(passo);
    return () => {
      observador.disconnect();
      window.removeEventListener('resize', aoRedimensionar);
      window.removeEventListener('scroll', aoRolar);
      cancelAnimationFrame(quadro);
      motor?.destruir();
    };
  }, []);

  const cap = CAPITULOS[capitulo]!;

  return (
    <section aria-label="Abertura" className="mergulho" ref={faixa}>
      <div className="mergulho-palco">
        <canvas aria-hidden="true" className="mergulho-canvas" ref={canvas} />
        {semWebgl && (
          <div
            aria-hidden="true"
            className="mergulho-parado"
            style={{ backgroundImage: `url(${JSON.stringify(urlFoto(FOTOS_MERGULHO[foto]!, 1024))})` }}
          />
        )}
        <div aria-hidden="true" className="mergulho-sombra" />

        <div className="mergulho-topo">
          {nav}
          <p className="mergulho-marca" aria-hidden="true">
            <span>Apt Carneiros</span>
            <small>Flat &amp; Casa</small>
          </p>
        </div>

        <div className={`mergulho-titulo fase-${fase}`}>
          <p className="mergulho-rotulo">
            <i aria-hidden="true" />
            {cap.rotulo}
          </p>
          {/* O h1 fica sempre no HTML (é o título da página para o Google);
              nos outros capítulos ele sai da tela e entra a frase do capítulo. */}
          <h1 className={capitulo === 0 ? undefined : 'sr-only'}>
            <span className="mergulho-linha">
              <span>
                <Assinatura texto={CAPITULOS[0].linhas[0]} />
              </span>
            </span>{' '}
            <span className="mergulho-linha">
              <span>
                <Assinatura atrasoMs={700} texto={CAPITULOS[0].linhas[1]} />
              </span>
            </span>
          </h1>
          {capitulo > 0 && (
            <p aria-hidden="true" className="mergulho-frase">
              {cap.linhas.map((l) => (
                <span className="mergulho-linha" key={l}>
                  <span>{l}</span>
                </span>
              ))}
            </p>
          )}
        </div>

        <div className="mergulho-cartoes">
          <div aria-hidden="true" className={rolou ? 'mergulho-dica some' : 'mergulho-dica'}>
            <i />
            Role para mergulhar
          </div>
          <a className="mergulho-cartao reserva" href="#reserva">
            <strong>
              {espacos}
              <small> espaços</small>
            </strong>
            <span>{resumo}</span>
            <em>Ver disponibilidade →</em>
          </a>
        </div>

        <p className="mergulho-nota">Imagens ilustrativas</p>
      </div>
    </section>
  );
}
