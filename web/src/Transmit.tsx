import { useState } from 'react'
import type { GameEvent, Order, View } from './api'

type Field = Extract<Order, { do: 'research' }>['field']

export function Letter({ message: m }: { message: NonNullable<GameEvent['message']> }) {
  return <>
    <q>{m.text}</q>
    {m.terms && <small>Recorded agreement</small>}
    {m.blueprints?.map((p,i) => <small key={i}> · {p.field} blueprint, level {p.level}</small>)}
    {m.readings?.map((r,i) => <small key={i}> · {r.star} on T{r.turn} · {r.fact
      ? (r.fact.inhabited ? 'inhabited' : 'empty') + ' · ' + r.fact.matter + ' matter'
      : 'heat ' + r.heat + ' ± ' + r.error}</small>)}
  </>
}

export function Transmit({ view, selected, queue }: { view: View; selected: string; queue: (o: Order) => boolean }) {
  const { briefing: b, survey } = view
  const [recipient, direct] = useState('')
  const [message, write] = useState('')
  const [relay, route] = useState('')
  const [reading, share] = useState('')
  const [field, teach] = useState<Field | ''>('')
  const [terms, pledge] = useState(false)
  const contacts = b.contacts ?? []
  const fields = (Object.keys(b.tech) as Field[]).filter(f => b.tech[f].level > 0)
  const stars = survey.map(s => s.star).sort()
  const readings = [...b.worlds.map(w => w.star), ...stars]
  const to = recipient.startsWith('star:') ? recipient.slice(5) : undefined
  const reply_to = recipient.startsWith('reply:') ? recipient.slice(6) : undefined
  const broadcast = recipient === 'all'
  // A changing map or a lost relay must never redirect an unfinished message.
  const valid = broadcast || (to && stars.includes(to)) || (reply_to && contacts.includes(reply_to))
  const available = valid && (!relay || b.relays.some(r => r.star === relay)) && (!field || fields.includes(field))
  function send() {
    if (!available || !message.trim()) return
    if (queue({ do:'speak', text:message.trim(), to, reply_to, terms, relay:relay || undefined,
      readings:reading ? [reading] : [], blueprints:field ? [field] : [] })) {
      write(''); direct(''); route(''); share(''); teach(''); pledge(false)
    }
  }

  return <details className="transmit"><summary>Transmit</summary>
    <label>Recipient<select value={recipient} onChange={e => {
      direct(e.target.value); share(''); teach(''); pledge(false)
    }}>
      <option value="" disabled>Choose a recipient</option>
      {recipient && !valid && <option disabled value={recipient}>Recipient unavailable</option>}
      {stars.includes(selected) && <option value={'star:' + selected}>Beam to {selected}</option>}
      {contacts.map(c => <option key={c} value={'reply:' + c}>Reply to {c}</option>)}
      <option value="all">Broadcast to everyone</option>
      <optgroup label="Other stars">{stars.filter(s => s !== selected).map(s =>
        <option key={s} value={'star:' + s}>Beam to {s}</option>)}</optgroup>
    </select></label>
    {broadcast && <small className="urgent">Everyone can hear this call. It gives off twice its energy cost in heat.</small>}
    <label>Message<textarea maxLength={240} value={message} onChange={e => write(e.target.value)} /></label>
    {(b.relays.length > 0 || relay) && <label>Transmit via<select value={relay} onChange={e => route(e.target.value)}>
      <option value="">Own world</option>
      {relay && !b.relays.some(r => r.star === relay) && <option disabled value={relay}>Relay unavailable</option>}
      {b.relays.map(r => <option key={r.star}>{r.star}</option>)}
    </select></label>}
    {valid && !broadcast && <>
      <label>Attach reading<select value={reading} onChange={e => share(e.target.value)}>
        <option value="">None</option>
        {readings.map(s => <option key={s} value={s}>{s}{b.worlds.some(w => w.star === s) && ' · your world'}</option>)}
      </select></label>
      {b.worlds.some(w => w.star === reading) && <small className="urgent">This shares current facts about your settlement.</small>}
      {(fields.length > 0 || field) && <label>Attach blueprint<select value={field} onChange={e => teach(e.target.value as Field | '')}>
        <option value="">None</option>
        {field && !fields.includes(field) && <option disabled value={field}>Blueprint unavailable</option>}
        {fields.map(f => <option key={f} value={f}>{f} · level {b.tech[f].level}</option>)}
      </select></label>}
    </>}
    <label className="check"><input type="checkbox" checked={terms} onChange={e => pledge(e.target.checked)} />Record as an agreement</label>
    {terms && <small>Visible in the replay. Players decide whether to keep their word.</small>}
    <button disabled={!message.trim() || !available} onClick={send}>Queue message</button>
  </details>
}
