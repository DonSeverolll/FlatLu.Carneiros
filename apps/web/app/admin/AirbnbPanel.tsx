'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, messageFor } from '@/lib/api';
import { dateTime, shortDate } from '@/lib/format';

type Status = {
  configurado: boolean;
  anuncio: string | null;
  urlFinal: string | null;
  ultimoSyncEm: string | null;
  ultimoOk: boolean | null;
  ultimoErro: string | null;
  reservas: number;
  bloqueios: number;
  conflitos: { inicio: string; fim: string; noites: number }[];
  linkExportacao: string;
};

/**
 * Calendário do espaço sincronizado com o Airbnb, nos dois sentidos:
 * o link iCal do anúncio entra aqui (reservas e bloqueios de lá fecham as
 * datas no site) e o link do site vai para o Airbnb (as reservas daqui fecham
 * as datas lá).
 */
export default function AirbnbPanel({ propertyId, unitName }: { propertyId: string; unitName: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState('');
  const [copiado, setCopiado] = useState(false);
  const base = `/api/admin/properties/${propertyId}/airbnb`;

  const carregar = useCallback(async () => {
    try {
      setStatus((await api<{ status: Status }>(base)).status);
    } catch (e) {
      setAviso(messageFor(e));
    }
  }, [base]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function agir(nome: string, chamada: () => Promise<{ status: Status }>, sucesso: string) {
    setOcupado(nome);
    setAviso('');
    try {
      setStatus((await chamada()).status);
      setAviso(sucesso);
    } catch (e) {
      setAviso(messageFor(e));
    } finally {
      setOcupado(null);
    }
  }

  function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const campo = event.currentTarget.elements.namedItem('url') as HTMLInputElement;
    const url = campo.value.trim();
    if (!url) return;
    void agir('salvar', () => api(base, { method: 'PUT', body: { url } }), `Airbnb conectado a ${unitName}.`).then(() => {
      campo.value = '';
    });
  }

  async function copiar() {
    if (!status) return;
    try {
      await navigator.clipboard.writeText(status.linkExportacao);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 2500);
    } catch {
      setAviso('Não deu para copiar automaticamente: selecione o link e copie.');
    }
  }

  return (
    <section className="panel airbnb-panel">
      <h2>Calendário do Airbnb</h2>
      <p className="hint">
        Mantém {unitName} igual no site e no Airbnb: o que é reservado ou bloqueado lá some do calendário daqui, e o
        que é reservado aqui fecha as datas lá.
      </p>

      {status === null ? (
        <p className="hint">Carregando…</p>
      ) : (
        <div className="airbnb-grid">
          <div>
            <h3>1. Airbnb → site</h3>
            {status.configurado ? (
              <>
                <p className={status.ultimoOk === false ? 'field-error' : 'airbnb-ok'}>
                  {status.ultimoOk === false
                    ? `Última leitura falhou: ${status.ultimoErro ?? 'erro desconhecido'}`
                    : status.ultimoSyncEm
                      ? `Sincronizado ${dateTime(status.ultimoSyncEm)} · ${status.reservas} reserva(s) e ${status.bloqueios} bloqueio(s) do Airbnb`
                      : 'Conectado, aguardando a primeira leitura.'}
                </p>
                <p className="hint">
                  Anúncio {status.anuncio} · link terminado em {status.urlFinal}. Atualiza sozinho a cada 15 minutos
                  de uso do site e sempre antes de uma reserva.
                </p>
                {status.conflitos.length > 0 && (
                  <div className="feedback" role="alert">
                    <strong>Datas vendidas nos dois lugares:</strong>
                    <ul>
                      {status.conflitos.map((c) => (
                        <li key={c.inicio}>
                          {shortDate(c.inicio)} a {shortDate(c.fim)} — {c.noites} noite(s) já reservadas no site
                        </li>
                      ))}
                    </ul>
                    Resolva com um dos hóspedes; o site manteve a reserva dele.
                  </div>
                )}
                <div className="row-actions">
                  <button
                    className="button small"
                    disabled={!!ocupado}
                    onClick={() => void agir('sincronizar', () => api(base, { method: 'POST', body: { acao: 'sincronizar' } }), 'Calendário do Airbnb lido agora.')}
                    type="button"
                  >
                    {ocupado === 'sincronizar' ? 'Lendo…' : 'Sincronizar agora'}
                  </button>
                  <button
                    className="link"
                    disabled={!!ocupado}
                    onClick={() => {
                      if (window.confirm(`Desconectar o Airbnb de ${unitName}? As datas que vieram de lá voltam a ficar livres no site.`)) {
                        void agir('remover', () => api(base, { method: 'PUT', body: { url: null } }), 'Airbnb desconectado.');
                      }
                    }}
                    type="button"
                  >
                    Desconectar
                  </button>
                </div>
              </>
            ) : (
              <p className="hint">
                No Airbnb: <strong>Calendário › Disponibilidade › Conectar calendários › Exportar calendário</strong>,
                copie o link e cole abaixo.
              </p>
            )}
            <form onSubmit={salvar}>
              <label>
                {status.configurado ? 'Trocar o link iCal do Airbnb' : 'Link iCal do Airbnb'}
                <input
                  autoComplete="off"
                  name="url"
                  placeholder="https://www.airbnb.com/calendar/ical/….ics?t=…"
                  spellCheck={false}
                  type="url"
                />
              </label>
              <button className="button small" disabled={!!ocupado} type="submit">
                {ocupado === 'salvar' ? 'Conectando…' : status.configurado ? 'Trocar link' : 'Conectar'}
              </button>
            </form>
          </div>

          <div>
            <h3>2. Site → Airbnb</h3>
            <p className="hint">
              No Airbnb: <strong>Calendário › Disponibilidade › Conectar calendários › Importar calendário</strong>,
              cole este link e dê o nome &quot;Site Apt Carneiros&quot;. O Airbnb relê o link sozinho a cada poucas horas.
            </p>
            <input className="airbnb-link" onFocus={(e) => e.currentTarget.select()} readOnly value={status.linkExportacao} />
            <div className="row-actions">
              <button className="button small" onClick={() => void copiar()} type="button">
                {copiado ? 'Copiado' : 'Copiar link'}
              </button>
              <button
                className="link"
                disabled={!!ocupado}
                onClick={() => {
                  if (window.confirm('Gerar um link novo? O antigo para de funcionar e precisa ser trocado no Airbnb.')) {
                    void agir('novo', () => api(base, { method: 'POST', body: { acao: 'novo-link' } }), 'Link novo gerado. Atualize no Airbnb.');
                  }
                }}
                type="button"
              >
                Gerar link novo
              </button>
            </div>
            <p className="hint">O link é secreto: quem tiver ele vê as datas ocupadas (sem nome de hóspede).</p>
          </div>
        </div>
      )}
      <p aria-live="polite" className="hint airbnb-aviso">
        {aviso}
      </p>
    </section>
  );
}
