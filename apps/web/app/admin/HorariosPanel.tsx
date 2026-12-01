'use client';

import { FormEvent, useState } from 'react';
import { api, messageFor } from '@/lib/api';

export type HorarioEspaco = {
  id: string;
  shortName: string;
  color: string;
  checkIn: string;
  checkInUntil: string;
  checkOut: string;
};

/**
 * Check-in e check-out de todos os espaços num quadro só. Os horários valem
 * para a vitrine, as perguntas frequentes, o contrato e o atendimento por IA.
 */
export default function HorariosPanel({ espacos }: { espacos: HorarioEspaco[] }) {
  const [salvos, setSalvos] = useState(espacos);
  const [linhas, setLinhas] = useState(espacos.map((e) => ({ ...e })));
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState(false);

  const mudou = linhas.some((l, i) => {
    const o = salvos[i]!;
    return l.checkIn !== o.checkIn || l.checkInUntil !== o.checkInUntil || l.checkOut !== o.checkOut;
  });

  function alterar(i: number, campo: 'checkIn' | 'checkInUntil' | 'checkOut', valor: string) {
    setLinhas((atual) => atual.map((l, j) => (j === i ? { ...l, [campo]: valor } : l)));
    setAviso('');
  }

  function igualarATodos() {
    const base = linhas[0]!;
    setLinhas((atual) => atual.map((l) => ({ ...l, checkIn: base.checkIn, checkInUntil: base.checkInUntil, checkOut: base.checkOut })));
    setErro(false);
    setAviso(`Horários de ${base.shortName} copiados para todos. Confira e salve.`);
  }

  async function salvar(event: FormEvent) {
    event.preventDefault();
    const invalida = linhas.find((l) => l.checkInUntil < l.checkIn);
    if (invalida) {
      setErro(true);
      setAviso(`${invalida.shortName}: o fim da entrada precisa ser depois do início.`);
      return;
    }
    setSalvando(true);
    setAviso('');
    try {
      await api('/api/admin/horarios', {
        method: 'PUT',
        body: {
          horarios: linhas.map((l) => ({ propertyId: l.id, checkIn: l.checkIn, checkInUntil: l.checkInUntil, checkOut: l.checkOut }))
        }
      });
      setErro(false);
      setAviso('Horários salvos. Já valem no site, no contrato e no atendimento.');
      setSalvos(linhas.map((l) => ({ ...l })));
    } catch (e) {
      setErro(true);
      setAviso(messageFor(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="panel horarios-panel" onSubmit={salvar}>
      <div className="horarios-topo">
        <h2>Check-in e check-out</h2>
        {linhas.length > 1 && (
          <button className="link" onClick={igualarATodos} type="button">
            Usar os horários de {linhas[0]!.shortName} em todos
          </button>
        )}
      </div>
      <p className="hint">
        Valem para todos os lugares onde o horário aparece: página do espaço, perguntas frequentes, contrato e
        atendimento por IA. Reservas já feitas não mudam de data.
      </p>
      <div className="horarios-tabela" role="table" aria-label="Horários por espaço">
        <div className="horarios-linha cabecalho" role="row">
          <span role="columnheader">Espaço</span>
          <span role="columnheader">Check-in a partir de</span>
          <span role="columnheader">Check-in até</span>
          <span role="columnheader">Check-out até</span>
        </div>
        {linhas.map((l, i) => (
          <div className="horarios-linha" key={l.id} role="row">
            <strong role="cell">
              <i className="unit-dot" style={{ background: l.color }} /> {l.shortName}
            </strong>
            <label role="cell">
              <span className="sr-only">Check-in a partir de, {l.shortName}</span>
              <input onChange={(e) => alterar(i, 'checkIn', e.target.value)} required step={300} type="time" value={l.checkIn} />
            </label>
            <label role="cell">
              <span className="sr-only">Check-in até, {l.shortName}</span>
              <input
                aria-invalid={l.checkInUntil < l.checkIn}
                onChange={(e) => alterar(i, 'checkInUntil', e.target.value)}
                required
                step={300}
                type="time"
                value={l.checkInUntil}
              />
            </label>
            <label role="cell">
              <span className="sr-only">Check-out até, {l.shortName}</span>
              <input onChange={(e) => alterar(i, 'checkOut', e.target.value)} required step={300} type="time" value={l.checkOut} />
            </label>
          </div>
        ))}
      </div>
      <div className="horarios-acoes">
        <button className="button small" disabled={salvando || !mudou} type="submit">
          {salvando ? 'Salvando…' : 'Salvar horários'}
        </button>
        <p aria-live="polite" className={erro ? 'field-error' : 'hint'}>
          {aviso}
        </p>
      </div>
    </form>
  );
}
