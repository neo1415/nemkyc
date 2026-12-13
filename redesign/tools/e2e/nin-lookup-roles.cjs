const path=require('path');const ROOT=process.cwd();const req=(m)=>require(require.resolve(m,{paths:[ROOT,path.join(ROOT,'apps/backend')]}));
const {initializeApp:ai}=req('firebase-admin/app');const {getFirestore}=req('firebase-admin/firestore');const {getAuth}=req('firebase-admin/auth');
ai({projectId:'demo-nemforms'});const db=getFirestore();
const {initializeApp}=req('firebase/app');const {getAuth:ca,connectAuthEmulator,signInWithEmailAndPassword}=req('firebase/auth');
(async()=>{const t=Date.now();const out=[];
for (const role of ['default','broker']) {
  const email=`s02.${role}.${t}@example.com`;const u=await getAuth().createUser({email,password:'S02-Pass-123!'});
  await db.collection('userroles').doc(u.uid).set({email,role,name:email});
  const app=initializeApp({apiKey:'demo-key',projectId:'demo-nemforms'},role);const a=ca(app);connectAuthEmulator(a,`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST||'127.0.0.1:9099'}`,{disableWarnings:true});
  await signInWithEmailAndPassword(a,email,'S02-Pass-123!');const tok=await a.currentUser.getIdToken();
  const call=async(body)=>{const r=await fetch(`http://localhost:${process.env.PORT||3002}/api/autofill/verify-nin`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${tok}`},body:JSON.stringify(body)});return {s:r.status,b:await r.json().catch(()=>({}))};};
  const bare=await call({nin:'12345678901'});
  const withMatch=await call({nin:'12345678901',match:{firstName:'X',lastName:'Y'}});
  console.log(role,'bare:',bare.s,bare.b.code||'', 'data keys:',Object.keys(bare.b.data||{}).join(',')||'-','| with match:',withMatch.s,'data:',withMatch.b.data?'present':'none','match:',withMatch.b.match?JSON.stringify(withMatch.b.match.matches):'-');
}
process.exit(0);})().catch(e=>{console.error(e);process.exit(2)});
