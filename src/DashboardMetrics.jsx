import React from 'react';
import { ArrowRight, CheckCircle2, Clock3, Users, XCircle } from 'lucide-react';

const metrics = [
  ['year_people', 'Visitors this calendar year', Users, 'neutral'],
  ['total_people', 'Visitors till date', Users, 'neutral'],
  ['onsite', 'Departure not recorded', Clock3, 'amber'],
  ['today', 'Today’s visitors', Users, 'neutral'],
  ['pending', 'Awaiting a final decision', Clock3, 'amber'],
  ['approved', 'Approved visits', CheckCircle2, 'green'],
  ['rejected', 'Rejected visits', XCircle, 'red']
];

export default function DashboardMetrics({ stats, busy, onSelect }) {
  return <div className="metrics">
    {metrics.map(([key, label, Icon, tone]) => (
      <button
        className="metric metric-link"
        type="button"
        key={key}
        onClick={() => onSelect(key)}
        disabled={busy || stats[key] == null}
        aria-label={`${label}: ${stats[key] ?? 'unavailable'}. View matching visits`}
      >
        <span className="metric-copy"><span>{key==='year_people'?label+' ('+(stats.date_ist||new Date().toISOString()).slice(0,4)+')':label}</span><strong>{stats[key] ?? '—'}</strong></span>
        <span className="metric-actions" aria-hidden="true">
          <span className={'metric-icon ' + tone}><Icon size={22}/></span>
          <ArrowRight className="metric-arrow" size={16}/>
        </span>
      </button>
    ))}
  </div>;
}
