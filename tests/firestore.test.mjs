// Local Firestore emulator only. Uses synthetic cases and identities.
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { strict as verify } from 'node:assert';
import { initializeTestEnvironment, assertFails as deny, assertSucceeds as allow } from '@firebase/rules-unit-testing';
import { collection, doc, getDocFromServer, getDocsFromServer, query, setDoc,
  updateDoc, deleteDoc, where, writeBatch, serverTimestamp, Timestamp, Bytes, setLogLevel } from 'firebase/firestore';

const host = process.env.FIRESTORE_EMULATOR_HOST || '';
if (!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(host)) {
  throw Error('Start the local Firestore emulator on localhost before running these tests.');
}
const env = await initializeTestEnvironment({
  projectId: 'demo-mk-private',
  firestore: {rules: await readFile(new URL('../firestore.rules',import.meta.url),'utf8')}
});
setLogLevel('error');
const user = uid => env.authenticatedContext(uid,{email:uid+'@example.invalid'}).firestore();
const anon = env.unauthenticatedContext().firestore();
const patient=user('patient'), guest=user('secondPatient'), owner=user('admin');
const agency=user('agency'), other=user('otherAgency'), candidate=user('newAgency');
const put = (db,path,value) => setDoc(doc(db,path),value);
const edit = (db,path,value) => updateDoc(doc(db,path),value);
const read = (db,path) => getDocFromServer(doc(db,path));
const list = (db,path,key,value) => getDocsFromServer(key ?
  query(collection(db,path),where(key,'==',value)) : collection(db,path));
const now=serverTimestamp;
const earlier=hours=>Timestamp.fromMillis(Date.now()-hours*3600000);
const patientInfo={name:'Example',email:'patient@example.invalid',phone:'+999999',address:'Test',country:'Test',notes:'Test notes'};
const chunk=786432;
const manifest=size=>({size,name:'document.pdf',type:'application/pdf'});
const data={patientUid:'patient',agencyUid:'',patient:patientInfo,treatmentId:'knee',consent:true,
  allowAgency:true,createdAt:now(),files:[manifest(5)],partCount:1};
const agencyData={ownerUid:'agency',name:'Demo',owner:'Staff',city:'Example',gst:'00DEMOX0000A1Z0',
  licence:'TEST',licenceType:'DEMO',hospitals:['Sample'],specialties:['knee'],hotels:[],apartments:[],
  transport:[],assistants:[],createdAt:now(),updatedAt:now(),status:'approved'};
const offer={authorUid:'admin',hospital:'Test',city:'Example',amount:1000,inclusions:'Test',
  exclusions:'None',hotels:[],apartments:[],assistants:[],transport:[],createdAt:now()};
const choices={stayType:'',stayIndex:-1,nights:1,assistantIndex:-1,assistantDays:1,transport:{}};
const booking={patientUid:'patient',agencyUid:'agency',treatmentId:'knee',basePrice:1000,offerId:'a',
  status:'requested',providerNote:'',appointment:null,choices,createdAt:now(),updatedAt:now()};
function submit(db,id,change={},sizes=[5]) {
  const batch=writeBatch(db);
  batch.set(doc(db,'cases/'+id),{...data,...change});
  sizes.forEach((size,i)=>batch.set(doc(db,'cases/'+id+'/parts/'+i),{
    bytes:Bytes.fromUint8Array(new Uint8Array(size))
  }));
  return batch.commit();
}
before(async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const [uid,role] of Object.entries({patient:'patient',secondPatient:'patient',admin:'admin',
      agency:'agency',otherAgency:'agency',wrong:'agency',newAgency:'agency'})) await put(db,'users/'+uid,{role});
    await put(db,'agencies/agency',agencyData);
    await put(db,'agencies/otherAgency',{...agencyData,ownerUid:'otherAgency'});
    await put(db,'agencies/wrong',{...agencyData,ownerUid:'wrong',specialties:['ivf']});
    await put(db,'listings/agency',{status:'approved',rates:{knee:1000}});
    await put(db,'bookings/legacy',{patientUid:'patient',agencyUid:'agency',status:'requested',basePrice:500});
  });
});
after(async()=>env.cleanup());

test('No public or signed-in legacy rate access. No self promotion.',async()=>{
  for(const db of [anon,guest,patient,agency,owner]){
    await deny(read(db,'listings/agency'));
    await deny(list(db,'listings','status','approved'));
    await deny(put(db,'listings/agency',{status:'approved'}));
  }
  const fresh=user('fresh');
  const profile={name:'Sample',email:'fresh@example.invalid',role:'admin',createdAt:now()};
  await deny(put(fresh,'users/fresh',profile));
  await allow(put(fresh,'users/fresh',{...profile,role:'patient'}));
  await deny(edit(fresh,'users/fresh',{role:'admin'}));
  await deny(read(patient,'users/secondPatient'));
  await deny(list(patient,'agencies'));
  await deny(read(patient,'agencies/agency'));
});
test('Profiles start pending. Only admin approves. Editing revokes approval.',async()=>{
  const profile={...agencyData,ownerUid:'newAgency'};
  await deny(put(candidate,'agencies/newAgency',profile));
  await allow(put(candidate,'agencies/newAgency',{...profile,status:'pending'}));
  await deny(edit(candidate,'agencies/newAgency',{status:'approved'}));
  await allow(edit(owner,'agencies/newAgency',{status:'approved'}));
  await deny(edit(candidate,'agencies/newAgency',{name:'Other'}));
  await allow(edit(candidate,'agencies/newAgency',{name:'Other',status:'pending',updatedAt:now()}));
});
test('Missing, corrupt and unauthorized submissions cannot create cases or orphan reports.',async()=>{
  for(const change of [{consent:false},{patientUid:'secondPatient'},{agencyUid:'agency'},
    {patient:{...patientInfo,notes:' '}},{files:[]},{files:[{...manifest(5),type:'text/html'}]},
    {files:[{...manifest(5),name:' '}]},
    {files:[manifest(6)]},{partCount:2},{createdAt:earlier(25)},{treatmentId:'any'}]){
    await deny(submit(patient,'bad',change));
  }
  await deny(put(patient,'cases/empty',data));
  await deny(submit(patient,'legacy'));
  await deny(submit(patient,'group.with.dots'));
  await deny(submit(patient,'bad',{partCount:2,files:[manifest(chunk+1)]},[3,1]));
  await deny(submit(patient,'bad',{},[5,5]));
  await deny(submit(anon,'bad'));
  await deny(submit(agency,'bad'));
  await deny(put(patient,'cases/bad/parts/0',{bytes:Bytes.fromUint8Array(new Uint8Array(5))}));
  verify.equal((await read(owner,'cases/bad')).exists(),false);
});
test('Full eight-part six MiB submission works within the Firestore access-call budget.',async()=>{
  await allow(submit(patient,'full',{files:Array(8).fill(manifest(chunk)),partCount:8},Array(8).fill(chunk)));
  await allow(read(patient,'cases/full/parts/7'));
  await deny(read(guest,'cases/full/parts/7'));
  await deny(deleteDoc(doc(patient,'cases/full/parts/0')));
});
test('Only owner, admin and an approved assigned specialist can see a case and reports.',async()=>{
  await allow(submit(patient,'private'));
  await allow(submit(patient,'noSharing',{allowAgency:false}));
  await deny(edit(owner,'cases/noSharing',{agencyUid:'agency'}));
  await deny(edit(owner,'cases/private',{agencyUid:'wrong'}));
  await deny(edit(owner,'cases/private',{agencyUid:'newAgency'}));
  await deny(edit(patient,'cases/private',{agencyUid:'agency'}));
  await deny(read(agency,'cases/private/parts/0'));
  await allow(edit(owner,'cases/private',{agencyUid:'agency'}));
  await deny(edit(owner,'cases/private',{agencyUid:'otherAgency'}));
  for(const db of [anon,guest,other]){
    await deny(read(db,'cases/private'));
    await deny(read(db,'cases/private/parts/0'));
    await deny(list(db,'cases/private/parts'));
  }
  for(const db of [patient,owner,agency]){
    await allow(read(db,'cases/private'));
    await allow(read(db,'cases/private/parts/0'));
  }
  await allow(list(patient,'cases','patientUid','patient'));
  await allow(list(agency,'cases','agencyUid','agency'));
  await allow(list(owner,'cases'));
  await deny(list(patient,'cases'));
  await deny(list(agency,'cases'));
  await deny(list(guest,'cases','patientUid','patient'));
});
test('Offers require an existing case and assigned reviewer. Server time locks early quotes.',async()=>{
  const path='cases/private/offers/a';
  await deny(put(owner,'cases/missing/offers/a',offer));
  await deny(put(owner,'cases/private/offers/o.bad',offer));
  await deny(put(guest,path,{...offer,authorUid:'secondPatient'}));
  await deny(put(patient,path,{...offer,authorUid:'patient'}));
  await deny(put(other,path,{...offer,authorUid:'otherAgency'}));
  await deny(put(agency,path,offer));
  await deny(put(owner,path,{...offer,amount:-10}));
  await allow(put(agency,path,{...offer,authorUid:'agency'}));
  await allow(put(owner,'cases/private/offers/b',offer));
  await deny(edit(owner,path,{amount:20}));
  await deny(read(patient,path));
  await deny(list(patient,'cases/private/offers'));
  await deny(put(patient,'bookings/private',booking));
  await allow(read(agency,path));
  await allow(read(owner,path));
  await env.withSecurityRulesDisabled(ctx=>edit(ctx.firestore(),'cases/private',{createdAt:earlier(25)}));
  await allow(read(patient,path));
  await allow(list(patient,'cases/private/offers'));
  for(const db of [anon,guest,other]){
    await deny(read(db,path));
    await deny(list(db,'cases/private/offers'));
  }
});
test('Bookings bind case, exact treatment, agency, patient, price and offered options.',async()=>{
  const path='bookings/private';
  for(const change of [{basePrice:1},{treatmentId:'cabg'},{patientUid:'secondPatient'},{agencyUid:'otherAgency'},
    {offerId:'missing'},{choices:{...choices,stayIndex:1,stayType:'hotels'}},{choices:{...choices,transport:{'0':1}}},
    {choices:{...choices,nights:99}},{estimatedTotal:5000}]){
    await deny(put(patient,path,{...booking,...change}));
  }
  await deny(put(guest,path,booking));
  await allow(put(patient,path,booking));
  await deny(put(owner,'cases/private/offers/late',offer));
  await deny(put(patient,path,booking));
  await deny(edit(agency,path,{basePrice:1}));
  for(const db of [owner,patient,agency]) await allow(read(db,'bookings/legacy'));
  for(const db of [anon,other,guest]) await deny(read(db,path));
  await allow(list(patient,'bookings','patientUid','patient'));
  await allow(list(agency,'bookings','agencyUid','agency'));
  const declaration={status:'confirmed',providerNote:'Approved',updatedAt:now(),
    appointment:{hospital:'Test',date:'2030-01-01',time:'12:30',hospitalConfirmed:true}};
  await deny(edit(agency,path,{...declaration,appointment:{...declaration.appointment,hospitalConfirmed:false}}));
  await deny(edit(guest,path,declaration));
  await deny(edit(patient,path,declaration));
  await allow(edit(agency,path,declaration));
  await allow(edit(owner,'bookings/legacy',declaration));
});
test('After 48h quotes stay available. Extras only allow offered indices and 1–90 quantities.',async()=>{
  await allow(submit(patient,'late'));
  await env.withSecurityRulesDisabled(ctx=>edit(ctx.firestore(),'cases/late',{createdAt:earlier(51)}));
  const options={hotels:[{name:'Sample',rate:5}],transport:Array(40).fill({name:'Example',rate:50})};
  await allow(put(owner,'cases/late/offers/a',{...offer,...options}));
  await allow(put(owner,'cases/late/offers/b',{...offer,transport:[{name:'Ride',rate:1}]}));
  await deny(put(patient,'bookings/late',{...booking,agencyUid:'',offerId:'b',choices:{...choices,transport:{'1':1}}}));
  await allow(list(patient,'cases/late/offers'));
  const path='bookings/late';
  for(const t of [{'40':1},{'0':91},{'0':1.1},{'0':-1},{'0':'99'},{'__bad':1}]){
    await deny(put(patient,path,{...booking,agencyUid:'',choices:{...choices,transport:t}}));
  }
  const transport=Object.fromEntries(Array.from({length:40},(_,i)=>[String(i),90]));
  await allow(put(patient,path,{...booking,agencyUid:'',choices:{...choices,stayType:'hotels',stayIndex:0,transport}}));
  await deny(edit(owner,'cases/late',{agencyUid:'agency'}));
});
test('Suspension revokes case, report, offer, booking and query access for that agency.',async()=>{
  await allow(submit(patient,'fallback'));
  await allow(edit(owner,'cases/fallback',{agencyUid:'agency'}));
  await allow(put(agency,'cases/fallback/offers/a',{...offer,authorUid:'agency'}));
  await allow(put(owner,'cases/fallback/offers/b',offer));
  await env.withSecurityRulesDisabled(ctx=>edit(ctx.firestore(),'cases/fallback',{createdAt:earlier(25)}));
  await allow(edit(owner,'agencies/agency',{status:'suspended'}));
  await deny(put(patient,'bookings/fallback',booking));
  await allow(put(patient,'bookings/fallback',{...booking,offerId:'b'}));
  await deny(read(agency,'bookings/fallback'));
  await allow(read(owner,'bookings/fallback'));
  for(const path of ['cases/private','cases/private/parts/0','cases/private/offers/a','bookings/private']){
    await deny(read(agency,path));
    await allow(read(patient,path));
  }
  await deny(list(agency,'cases','agencyUid','agency'));
  await deny(put(agency,'cases/private/offers/c',{...offer,authorUid:'agency'}));
});

test('Coordinator questions remain private, owner-bound and limited to non-file fields.',async()=>{
  const path='helpRequests/inbox';
  const details={patientUid:'patient',topic:'consultation',message:'Can I request an online consultation?',
    country:'',language:'English',channel:'dashboard',phone:'',createdAt:now()};
  for(const db of [anon,guest,owner,other])await deny(put(db,path,details));
  await deny(put(other,path,{...details,patientUid:'otherAgency'}));
  for(const change of [{channel:'phone'},{phone:'+919999999999'},{topic:'unknown'},{message:' '},
    {files:['sample']},{reply:'Self review'},{createdAt:earlier(1)},{message:'x'.repeat(651)}]){
    await deny(put(patient,path,{...details,...change}));
  }
  await allow(put(patient,path,details));
  await allow(put(patient,'helpRequests/callback',{...details,channel:'phone',phone:'+44 1234 567890'}));
  await allow(read(patient,path));await allow(read(owner,path));
  await allow(list(owner,'helpRequests'));
  await allow(list(patient,'helpRequests','patientUid','patient'));
  await deny(list(patient,'helpRequests'));
  await deny(list(guest,'helpRequests','patientUid','patient'));
  for(const db of [anon,guest,other])await deny(read(db,path));
  const answer={reply:'Please confirm the preferred day.',repliedAt:now()};
  for(const db of [anon,patient,guest,other])await deny(edit(db,path,answer));
  for(const change of [{message:'Changed'},{patientUid:'secondPatient'},{reply:' '},{repliedAt:earlier(1)}]){
    await deny(edit(owner,path,{...answer,...change}));
  }
  await allow(edit(owner,path,answer));
  verify.equal((await read(patient,path)).data().reply,answer.reply);
  await deny(read(guest,path));await deny(read(other,path));
  await deny(edit(owner,path,{...answer,reply:'Changed'}));
  await deny(deleteDoc(doc(patient,path)));
});
test('Public contact is opt-in, exact-path and admin-only to edit. No adjacent records.', async()=>{
  const path='publicInfo/contact', details={wa:'+919999999999',mail:'contact@example.org'};
  await allow(read(anon,path));
  await env.withSecurityRulesDisabled(async ctx=>put(ctx.firestore(),path,{...details,privateNote:'test'}));
  await deny(read(anon,path));
  for(const db of [anon,patient,agency,guest])await deny(put(db,path,details));
  for(const data of [{wa:'https://example.org'},{mail:'invalid'},{patientUid:'guest'},{price:111}]){
    await deny(put(owner,path,{...details,...data}));
  }
  await allow(put(owner,path,details));await allow(read(anon,path));await deny(list(anon,'publicInfo'));
  await deny(read(anon,'publicInfo/hidden'));
  await allow(put(owner,path,{wa:'',mail:''}));
});
test('Requests accept structured preferences and private clinical team/stay details only within limits.',async()=>{
  const pref={hospital:'Example',doctor:'Example User',destination:'Pune',language:'Arabic',video:true};
  await allow(submit(patient,'newTx',{treatmentId:'valve',preferences:pref}));
  await deny(submit(patient,'newTx2',{treatmentId:'valve',preferences:{...pref,price:1}}));
  await deny(submit(patient,'newTx3',{treatmentId:'valve',preferences:{...pref,language:'x'.repeat(61)}}));
  await allow(put(owner,'cases/newTx/offers/main',{...offer,doctor:'Unit',stay:'About 3 days',coordinator:'Team A'}));
  await deny(read(patient,'cases/newTx/offers/main'));
  await deny(put(owner,'cases/newTx/offers/error',{...offer,doctor:'x'.repeat(141)}));
});
