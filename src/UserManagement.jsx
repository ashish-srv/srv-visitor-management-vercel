import UserAccessOptions from './UserAccessOptions.jsx';
import React,{useEffect,useState} from 'react';
import {Plus,ShieldCheck,UserPlus} from 'lucide-react';
import {canConfigurePermission,defaultPermissions,permissionLabels,permissionsFor,roleLabels} from './permissions.js';
import ExistingPersonPicker from './ExistingPersonPicker.js';

function accessLabels(permissions) {
 const labels=Object.keys(permissionLabels).filter(key=>permissions[key]===true).map(key=>permissionLabels[key]);
 if (permissions.manage_attendance===null) {
  labels.push(permissions.register_visitors?'Visitor check-in only':'Visitor checkout only');
 }
 return labels.join('; ')||'No permissions';
}

export default function UserManagement({api}){
 const [users,setUsers]=useState([]),[people,setPeople]=useState([]),[editing,setEditing]=useState(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const load=async()=>{setLoading(true);try{const [accounts,contacts]=await Promise.all([api('/admin/users'),api('/admin/users/people')]);setUsers(accounts);setPeople(contacts);}catch(e){setError(e.message);}finally{setLoading(false);}};
 useEffect(()=>{load();},[]);
 const set=(key,value)=>setEditing(p=>({...p,[key]:value}));
 const add=fromPerson=>{setError('');setMessage('');setEditing({name:'',email:'',role:'application_user',permissions:defaultPermissions('application_user'),active:true,...(fromPerson?{fromPerson:true,personId:''}:{})});};
 async function save(e){e.preventDefault();setBusy(true);setError('');try{await api('/admin/users',editing,'PUT');setEditing(null);await load();setMessage('User access saved. Role and permission changes take effect on their next request.');}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function toggle(user){setBusy(true);setError('');try{await api('/admin/users',{...user,active:!user.active},'PUT');await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
 const selectedPermissions=editing?permissionsFor(editing.role,editing.permissions):{};
 return <div><div className="section-title"><div><h2>Application Users & permissions</h2><p>Google sign-in requires an active account here. Super Admin controls each account’s role, permitted actions and assigned desk offices.</p></div><div className="inline-actions"><button className="button" disabled={busy||loading} onClick={()=>add(true)}><UserPlus size={16}/> Add existing host / fixed recipient</button><button className="button primary" disabled={busy||loading} onClick={()=>add(false)}><Plus size={16}/> Add user</button></div></div>
 {error&&<div className="notice error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
 <div className="scroll-table"><table className="app-users-table"><thead><tr><th>User</th><th>Role</th><th>Access</th><th>State</th><th>Actions</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td><strong>{u.name||u.email}</strong><small>{u.email}</small><small>{u.google_linked?'Google account linked':'Ready for first Google sign-in'}</small></td><td>{roleLabels[u.role]}</td><td>{u.role==='super_admin'?'Full access':accessLabels(u.permissions)}</td><td>{u.active?'Active':'Inactive'}</td><td><div className="inline-actions"><button className="button small" disabled={busy} onClick={()=>{setError('');setEditing({...u,permissions:{...u.permissions}});}}>Edit access</button><button className="button small quiet" disabled={busy} onClick={()=>toggle(u)}>{u.active?'Deactivate':'Activate'}</button></div></td></tr>)}</tbody></table>{!users.length&&<p className="empty-small">Add your own Google Workspace email as Super Admin first. Keep password recovery enabled until Google sign-in has been tested.</p>}</div>
 {editing&&<section className="user-access-editor"><h3><ShieldCheck size={18}/> {editing.id?'Edit access':editing.fromPerson?'Add existing person to Application Users':'Add Google user'}</h3><form onSubmit={save}>
 {editing.fromPerson&&<ExistingPersonPicker people={people} value={editing.personId} disabled={busy||loading} onChange={person=>setEditing(p=>({...p,personId:person?.id||'',name:person?.name||'',email:person?.email||''}))}/>}
 <div className="form-grid">
 <label className="field"><span>Name</span><input value={editing.name} maxLength={100} readOnly={!!editing.fromPerson} onChange={e=>set('name',e.target.value)}/></label>
 <label className="field"><span>Google Workspace email *</span><input type="email" required readOnly={!!editing.id||!!editing.fromPerson} value={editing.email} onChange={e=>set('email',e.target.value)}/><small>{editing.fromPerson?'Uses the selected person’s saved email for Google sign-in.':'Use the email returned by Google sign-in.'}</small></label>
 <label className="field"><span>Role</span><select value={editing.role} onChange={e=>setEditing(p=>({...p,role:e.target.value,permissions:defaultPermissions(e.target.value)}))}>{Object.entries(roleLabels).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
 </div><UserAccessOptions user={editing} onChange={setEditing}/><h4>{editing.role==='super_admin'?'Super Admin has full access':'Choose permitted actions'}</h4><div className="permission-grid">{Object.entries(permissionLabels).map(([key,label])=>{
  const partial = key==='manage_attendance' && selectedPermissions[key]===null;
  return <label className="check-label" key={key}>
    <input
      type="checkbox"
      checked={selectedPermissions[key]===true || partial}
      ref={input=>{if(input)input.indeterminate=partial;}}
      disabled={!canConfigurePermission(editing.role,key,selectedPermissions)}
      onChange={e=>{
        const checked=e.target.checked;
        setEditing(p=>({...p,permissions:permissionsFor(p.role,{...p.permissions,[key]:checked})}));
      }}
    />{label}
  </label>;
 })}</div>
 <p className="small-text muted">Application Users start with view access. Choose the actions allowed for this person. Desk users can check visitors in and out within their assigned offices without all-visitor history access. Other history actions follow their individual permissions. Only Super Admin can manage users and permissions.</p>
 {selectedPermissions.manage_attendance===null&&<p className="small-text muted">
  This account currently has {selectedPermissions.register_visitors?'check-in only':'checkout only'} access. Clear the box and select it again to grant both actions.
 </p>}
 <label className="check-label"><input type="checkbox" checked={editing.active} onChange={e=>set('active',e.target.checked)}/> Active account</label><div className="inline-actions"><button className="button primary" disabled={busy||editing.fromPerson&&!editing.personId}>{busy?'Saving…':'Save user access'}</button><button type="button" className="button" disabled={busy} onClick={()=>{setEditing(null);setError('');}}>Cancel</button></div></form></section>}
 </div>;
}
