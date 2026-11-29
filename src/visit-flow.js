export const notificationEvents={
 booking:'New visit registration',
 schedule:'Scheduled date/time changed',
 booking_decision:'Host booking approval or rejection',
 arrival_request:'Guest arrived and is awaiting host approval',
 entry_decision:'Host arrival approval or rejection',
 checked_in:'Entry verified and guest checked in',
 exit_requested:'Exit requested',
 checked_out:'Checkout completed'
};
export const dayIST=value=>new Date(value).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
export function attendanceLabel(visit,now=new Date()){
 if(visit.flow_version!==2)return visit.onsite_count>0?'Departure not recorded':'Checked out';
 if(visit.entry_state==='checked_in'&&dayIST(visit.entered_at)!==dayIST(now))return 'Not checked out';
 return ({expected:'Expected',waiting_host:'Arrived — awaiting host approval',rejected:'Entry declined',checked_in:'Checked in',checked_out:'Checked out'})[visit.entry_state]||visit.entry_state;
}
