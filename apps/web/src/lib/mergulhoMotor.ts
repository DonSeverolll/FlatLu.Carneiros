import { FOTOS_MERGULHO, urlFoto, type Tamanho } from './mergulho';

/**
 * Motor do mergulho (WebGL 2, só no navegador).
 *
 * A posição é um número T contado em fotos: T = k + f. A foto k é desenhada
 * no centro, ampliada 2^f; a k+1 vai por cima do meio dela, com metade do
 * tamanho; a k+2, com um quarto. Como o meio de cada foto É a foto seguinte,
 * não há corte. As fotos de cima somem nas bordas (3% do lado) e a borda da
 * primeira se fecha de f = 0,72 a 1, quando ela cobre a tela e vira a k.
 * Um único passe: cada pixel lê as três fotos e mistura pelas máscaras.
 */

const VERTICE = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENTO = `#version 300 es
precision highp float;
uniform sampler2D u0;
uniform sampler2D u1;
uniform sampler2D u2;
uniform vec2 uRes;
uniform float uLado;
uniform float uF;
uniform float uTem1;
uniform float uTem2;
uniform vec3 uAgua;
uniform float uTempo;
uniform float uOndas;
out vec4 cor;

float borda(vec2 uv) { return min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)); }

float mascara(vec2 uv, float e) {
  float b = borda(uv);
  if (b < 0.0) return 0.0;
  return e <= 0.0001 ? 1.0 : smoothstep(0.0, e, b);
}

// Água que respira: ondas finas na horizontal, só no anel da própria foto
// (fora do meio, que é a foto seguinte) e somem nas duas bordas do anel.
vec2 ondular(vec2 uv, float topo, float pxUv) {
  if (uOndas < 0.5 || topo < 0.0 || uv.y < topo) return uv;
  vec2 d = abs(uv - 0.5);
  float anel = max(d.x, d.y) - 0.25;
  float w = smoothstep(0.0, 0.04, borda(uv)) * smoothstep(0.0, 0.04, anel) * smoothstep(topo, topo + 0.05, uv.y);
  float onda = sin(uv.y * 1400.0 * (0.35 + uv.y - topo) - uTempo * 1.4 + sin(uv.x * 12.0 + uTempo * 0.35) * 2.5);
  return uv + vec2(onda * pxUv * 0.7 * w, 0.0);
}

float brilho(vec2 uv, float topo) {
  if (uOndas < 0.5 || topo < 0.0 || uv.y < topo) return 0.0;
  vec2 d = abs(uv - 0.5);
  float w = smoothstep(0.0, 0.04, borda(uv)) * smoothstep(0.0, 0.04, max(d.x, d.y) - 0.25);
  return w * 0.035 * pow(max(0.0, sin(uv.y * 900.0 - uTempo * 1.1 + uv.x * 40.0)), 12.0);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x - uRes.x * 0.5, uRes.y * 0.5 - gl_FragCoord.y);
  vec2 uv0 = p / uLado + 0.5;
  vec2 uv1 = p / (uLado * 0.5) + 0.5;
  vec2 uv2 = p / (uLado * 0.25) + 0.5;

  vec2 a0 = ondular(uv0, uAgua.x, 1.0 / uLado);
  vec2 a1 = ondular(uv1, uAgua.y, 2.0 / uLado);
  vec2 a2 = ondular(uv2, uAgua.z, 4.0 / uLado);

  vec3 c = texture(u0, clamp(a0, 0.0, 1.0), -0.5).rgb + brilho(uv0, uAgua.x);
  float e1 = 0.03 * (1.0 - smoothstep(0.72, 1.0, uF));
  float m1 = uTem1 * mascara(uv1, e1);
  c = mix(c, texture(u1, clamp(a1, 0.0, 1.0), -0.5).rgb + brilho(uv1, uAgua.y), m1);
  float m2 = uTem2 * mascara(uv2, 0.03);
  c = mix(c, texture(u2, clamp(a2, 0.0, 1.0), -0.5).rgb + brilho(uv2, uAgua.z), m2);
  cor = vec4(c, 1.0);
}`;

type Foto = { tex: WebGLTexture | null; tamanho: number; carregando: boolean };

export type Motor = {
  /** Desenha a posição T (0 … número de fotos − 1). */
  desenhar(t: number, tempo: number): void;
  redimensionar(): void;
  destruir(): void;
};

/** null quando o aparelho não tem WebGL 2 (a página usa a foto parada). */
export function criarMotor(
  canvas: HTMLCanvasElement,
  opcoes: { ondas: boolean; aoCarregar: (prontas: number, total: number) => void }
): Motor | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;

  const compilar = (tipo: number, fonte: string) => {
    const s = gl.createShader(tipo)!;
    gl.shaderSource(s, fonte);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const programa = gl.createProgram()!;
  gl.attachShader(programa, compilar(gl.VERTEX_SHADER, VERTICE));
  gl.attachShader(programa, compilar(gl.FRAGMENT_SHADER, FRAGMENTO));
  gl.linkProgram(programa);
  if (!gl.getProgramParameter(programa, gl.LINK_STATUS)) return null;
  gl.useProgram(programa);

  // Um triângulo que cobre a tela.
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(programa, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const u = (nome: string) => gl.getUniformLocation(programa, nome);
  const U = {
    u0: u('u0'), u1: u('u1'), u2: u('u2'), res: u('uRes'), lado: u('uLado'), f: u('uF'),
    tem1: u('uTem1'), tem2: u('uTem2'), agua: u('uAgua'), tempo: u('uTempo'), ondas: u('uOndas')
  };
  gl.uniform1i(U.u0, 0);
  gl.uniform1i(U.u1, 1);
  gl.uniform1i(U.u2, 2);

  // Textura de 1×1 para quando não há foto naquela camada.
  const vazia = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, vazia);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([13, 20, 32, 255]));

  const fotos: Foto[] = FOTOS_MERGULHO.map(() => ({ tex: null, tamanho: 0, carregando: false }));
  let destruido = false;

  function subir(i: number, img: HTMLImageElement, tamanho: number) {
    if (destruido || !gl) return;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    const antiga = fotos[i]!.tex;
    fotos[i] = { tex, tamanho, carregando: false };
    if (antiga) gl.deleteTexture(antiga);
  }

  function baixar(i: number, tamanho: Tamanho): Promise<void> {
    fotos[i]!.carregando = true;
    return new Promise((ok) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        img.decode().catch(() => undefined).finally(() => {
          subir(i, img, tamanho);
          ok();
        });
      };
      img.onerror = () => {
        fotos[i]!.carregando = false;
        ok();
      };
      img.src = urlFoto(FOTOS_MERGULHO[i]!, tamanho);
    });
  }

  // 512 de todas primeiro (o carregador acompanha); depois as melhores.
  let prontas = 0;
  void Promise.all(
    FOTOS_MERGULHO.map((_, i) =>
      baixar(i, 512).then(() => {
        prontas++;
        opcoes.aoCarregar(prontas, FOTOS_MERGULHO.length);
      })
    )
  ).then(async () => {
    const telefone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    const melhor: Tamanho = canvas.width > 1100 && !telefone ? 2048 : 1024;
    for (const tamanho of melhor === 2048 ? ([1024, 2048] as const) : ([1024] as const)) {
      for (const i of ordemPorPerto()) {
        if (destruido) return;
        if (fotos[i]!.tamanho < tamanho) await baixar(i, tamanho);
      }
    }
  });

  let atual = 0;
  /** Da foto da tela para as mais distantes. */
  function ordemPorPerto() {
    return FOTOS_MERGULHO.map((_, i) => i).sort((a, b) => Math.abs(a - atual - 0.6) - Math.abs(b - atual - 0.6));
  }

  function redimensionar() {
    // Densidade até 2 e no máximo ~9,5 milhões de pixels.
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    while (dpr > 1 && w * h * dpr * dpr > 9.5e6) dpr -= 0.25;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    gl!.viewport(0, 0, canvas.width, canvas.height);
  }
  redimensionar();

  const ultima = FOTOS_MERGULHO.length - 1;
  function desenhar(t: number, tempo: number) {
    if (destruido) return;
    const T = Math.min(Math.max(t, 0), ultima);
    const k = Math.min(Math.floor(T), ultima);
    const f = T - k;
    atual = k;
    const lado = Math.max(canvas.width, canvas.height) * Math.pow(2, f);
    const camada = (n: number) => (n <= ultima ? fotos[n]!.tex : null);
    const agua = (n: number) => (n <= ultima ? FOTOS_MERGULHO[n]!.agua ?? -1 : -1);
    const t0 = camada(k);
    const t1 = camada(k + 1);
    const t2 = camada(k + 2);

    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, t0 ?? vazia);
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.bindTexture(gl!.TEXTURE_2D, t1 ?? vazia);
    gl!.activeTexture(gl!.TEXTURE2);
    gl!.bindTexture(gl!.TEXTURE_2D, t2 ?? vazia);
    gl!.uniform2f(U.res, canvas.width, canvas.height);
    gl!.uniform1f(U.lado, lado);
    gl!.uniform1f(U.f, f);
    gl!.uniform1f(U.tem1, t1 ? 1 : 0);
    gl!.uniform1f(U.tem2, t2 ? 1 : 0);
    gl!.uniform3f(U.agua, agua(k), agua(k + 1), agua(k + 2));
    gl!.uniform1f(U.tempo, tempo);
    gl!.uniform1f(U.ondas, opcoes.ondas ? 1 : 0);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  return {
    desenhar,
    redimensionar,
    destruir() {
      destruido = true;
      for (const f of fotos) if (f.tex) gl.deleteTexture(f.tex);
      gl.deleteTexture(vazia);
      gl.deleteBuffer(buf);
      gl.deleteProgram(programa);
    }
  };
}
