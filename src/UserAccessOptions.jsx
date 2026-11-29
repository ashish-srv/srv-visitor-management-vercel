import React from 'react';
import MultiSelect from './MultiSelect.js';
import {notificationEvents} from './visit-flow.js';
export default function UserAccessOptions({user,onChange}){
 const notifications=user.notifications||{mode:'off',events:[]};
 return <>{user.role==='staff'&&<><MultiSelect label="Assigned desk offices" placeholder="Choose at least one office" options={['Pune','Kolkata','Delhi'].map(value=>({value,label:value}))} value={user.offices||[]} onChange={offices=>onChange({...user,offices})}/><p className="small-text muted">Desk actions and visitor history are restricted to these offices. Desk access does not require all-visitor history permission.</p></>}
 {user.role==='super_admin'&&<section className="settings-section"><h4>Super Admin email updates</h4><label className="field"><span>Additional operational email copies</span><select value={notifications.mode} onChange={e=>onChange({...user,notifications:{...notifications,mode:e.target.value}})}><option value="off">Off</option><option value="all">All updates</option><option value="custom">Choose updates</option></select></label>
 {notifications.mode==='custom'&&<div className="permission-grid">{Object.entries(notificationEvents).map(([key,label])=><label className="check-label" key={key}><input type="checkbox" checked={notifications.events.includes(key)} onChange={e=>onChange({...user,notifications:{...notifications,events:e.target.checked?[...notifications.events,key]:notifications.events.filter(v=>v!==key)}})}/>{label}</label>)}</div>}
 <p className="small-text muted">These preferences control extra operational copies for the verified-entry flow. Selected-host requests and fixed-recipient duties still apply. Codes are sent only to the people involved in verification. A recipient receives one email per event.</p></section>}</>;
}
