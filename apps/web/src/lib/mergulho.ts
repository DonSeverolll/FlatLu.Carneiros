/**
 * Fotos do mergulho da abertura: um trecho do anel de 33 fotos do AERIS Sky
 * Homes (empreendimento fictício), só a parte de mar. Cada foto tem a
 * seguinte, pela metade, exatamente no meio — por isso o zoom não tem cortes.
 * São imagens ILUSTRATIVAS, não do imóvel; a página diz isso na tela.
 *
 * Ordem do mergulho: jardim em degraus → píer → pavilhão sobre a água →
 * sala do pavilhão → janela para o mar → mar aberto.
 */

const BASE =
  'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2F';

/** Qualidade pedida ao proxy para cada largura. */
const QUALIDADE: Record<Tamanho, number> = { 512: 72, 1024: 80, 2048: 78, 4096: 74 };

export type Tamanho = 512 | 1024 | 2048 | 4096;

export type FotoMergulho = {
  arquivo: string;
  titulo: string;
  linha: string;
  /** Água que "respira" (ondulação leve): topo da água em fração da altura. */
  agua?: number;
};

export const FOTOS_MERGULHO: FotoMergulho[] = [
  {
    arquivo: 'hf_20261127_103134_58cdac9d-4ee1-404d-9d77-da1eec44a0b5.cfa4454e6b5afeddc7d0ca0f7b2fd783ac703d8846c7531c5803181ab0788e46.png',
    titulo: 'Jardim em degraus',
    linha: 'Buganvílias até a água'
  },
  {
    arquivo: 'hf_20261127_103127_bb602cee-b9e9-4d89-9923-d93125f25a0b.75fd6e7123b61ba4f43dd4548837cf87a5461c4262b8e910d0c0fc5a32b55060.png',
    titulo: 'O píer',
    linha: 'Madeira e lanternas'
  },
  {
    arquivo: 'hf_20261127_103116_5b7a60c4-e3a1-4f13-82fc-37c5a6da17fd.afd28714cdcf654ce94fcc08e1f121975f0492bdcc64ee5e22f49a1d8c8ed594.png',
    titulo: 'Pavilhão',
    linha: 'Vidro sobre a água'
  },
  {
    arquivo: 'hf_20261127_103107_57e9046f-b610-4bb7-9c04-b3913e47664c.b7fd69581b6795aa6e08d328111a4aa018e06a529704855abd447603fa5b6a41.png',
    titulo: 'Sala do pavilhão',
    linha: 'Madeira e linho'
  },
  {
    arquivo: 'hf_20261127_103100_88dafdaa-1c9d-4ecd-a103-c126598e53c1.64513799efced4d90c8377d5a497ba892f84b488a6851ee64127e6a07b6501ae.png',
    titulo: 'Janela para o mar',
    linha: 'Aberta para o horizonte'
  },
  {
    arquivo: 'hf_20261127_103446_39e5a1bc-2fa3-48d5-aca2-a97e1a815f3c.c4e94cc146d2bd7587499732b90e3a48c6e6bf4eda81f4b94c1fbc11d1091133.png',
    titulo: 'Mar aberto',
    linha: 'O horizonte ao pôr do sol',
    agua: 0.59
  }
];

export function urlFoto(foto: FotoMergulho, tamanho: Tamanho): string {
  return `${BASE}${foto.arquivo}&w=${tamanho}&q=${QUALIDADE[tamanho]}`;
}

/** Capítulos: o título só muda quando o capítulo muda. `fotos` = índices. */
export const CAPITULOS = [
  { rotulo: '01 · Praia dos Carneiros — PE', linhas: ['Flat para alugar', 'na Praia dos Carneiros.'], fotos: [0] },
  { rotulo: '02 · O caminho', linhas: ['Desça até', 'a água.'], fotos: [1, 2] },
  { rotulo: '03 · A vista', linhas: ['Seu intervalo entre', 'o mar e o tempo.'], fotos: [3, 4] },
  { rotulo: '04 · O mar', linhas: ['Litoral sul', 'de Pernambuco.'], fotos: [5] }
] as const;

export function capituloDaFoto(indice: number): number {
  const i = CAPITULOS.findIndex((c) => (c.fotos as readonly number[]).includes(indice));
  return i < 0 ? 0 : i;
}
