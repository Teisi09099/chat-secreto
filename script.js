// ===== Chat Secreto =====
// CÓMO VA EL SERVIDOR (en simple):
// - GitHub Pages guarda esta página (solo archivos).
// - Firebase Realtime Database es el servidor gratis en tiempo real:
//   lleva los mensajes de una persona a otra, pero SOLO cifrados.
// - La contraseña nunca sale de tu navegador. Sin ella, nadie lee nada.
//
// PARA ACTIVAR FIREBASE: crea un proyecto en console.firebase.google.com,
// activa Realtime Database y pega aquí tu configuración:
// const FIREBASE_CONFIG = { apiKey:"...", authDomain:"...", databaseURL:"https://TU-PROYECTO-default-rtdb.firebaseio.com", projectId:"..." };
// Mientras sea null, funciona en MODO LOCAL: dos pestañas de la misma compu.
const FIREBASE_CONFIG = {apiKey:"AIzaSyCZtbZrAWwdYUCioJ94xxU-svfhKWltxT4",authDomain:"chat-secreto-78c31.firebaseapp.com",databaseURL:"https://chat-secreto-78c31-default-rtdb.firebaseio.com",projectId:"chat-secreto-78c31",storageBucket:"chat-secreto-78c31.firebasestorage.app",messagingSenderId:"402139236886",appId:"1:402139236886:web:1d086d6663d22617440337"};

const $=s=>document.querySelector(s);
const enc=new TextEncoder(), dec=new TextDecoder();
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const idYo=Math.random().toString(36).slice(2,10);
let sala=null, clave="", apodo="", meta=null, canal=null, db=null, llaves={}, vistos=new Set(), presencia={};

function avisar(t){$('#aviso').textContent=t;}
function codigoNuevo(){const c="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";return [...crypto.getRandomValues(new Uint8Array(6))].map(n=>c[n%c.length]).join("");}

// Llave AES-GCM derivada con PBKDF2. Rota cada 5 minutos (época):
// mensajes viejos usan su época, así robar uno no abre los demás.
async function llave(epoca){
 if(llaves[epoca])return llaves[epoca];
 const base=await crypto.subtle.importKey("raw",enc.encode(clave),"PBKDF2",false,["deriveKey"]);
 llaves[epoca]=await crypto.subtle.deriveKey(
  {name:"PBKDF2",salt:enc.encode(meta.salt+":"+epoca),iterations:150000,hash:"SHA-256"},
  base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
 return llaves[epoca];
}
async function cifrar(texto){
 const epoca=Math.floor(Date.now()/300000), iv=crypto.getRandomValues(new Uint8Array(12));
 const datos=await crypto.subtle.encrypt({name:"AES-GCM",iv},await llave(epoca),enc.encode(texto));
 return {epoca,iv:b64(iv),datos:b64(datos)};
}
async function descifrar(m){
 const datos=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(m.iv)},await llave(m.epoca),unb64(m.datos));
 return dec.decode(datos);
}

// Verificación: 4 emojis iguales en ambos lados = es la persona correcta.
async function emojis(){
 const h=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(sala+meta.salt)));
 const e=["🌙","⭐","🔥","💜","🦊","🌊","🍓","🎧","🚀","🌸","⚡","🐙"];
 return [...h.slice(0,4)].map(n=>e[n%e.length]).join(" ");
}

// ===== Transporte: Firebase o modo local =====
function usarFirebase(){return FIREBASE_CONFIG && window.firebase;}
function refSala(){return db.ref("salas/"+sala);}
async function guardarMeta(){
 if(usarFirebase())await refSala().child("meta").set(meta);
 else localStorage.setItem("cs-meta-"+sala,JSON.stringify(meta));
}
async function leerMeta(cod){
 if(usarFirebase()){const s=await db.ref("salas/"+cod+"/meta").once("value");return s.val();}
 return JSON.parse(localStorage.getItem("cs-meta-"+cod)||"null");
}
function enviarCrudo(m){
 if(usarFirebase())refSala().child("mensajes").push(m);
 else canal.postMessage(m);
}
function escuchar(){
 if(usarFirebase()){
  refSala().child("mensajes").on("child_added",s=>recibir({...s.val(),_key:s.key}));
  refSala().child("mensajes").on("child_removed",s=>quitar(s.key));
  refSala().child("presencia").on("value",s=>{presencia=s.val()||{};});
  refSala().child("meta").on("value",s=>{if(!s.val())salaDestruida();});
 }else{
  canal=new BroadcastChannel("chat-secreto-"+sala);
  canal.onmessage=e=>recibir(e.data);
 }
}
function borrarRemoto(key){
 if(usarFirebase()&&key)refSala().child("mensajes/"+key).remove();
 else if(canal)canal.postMessage({tipo:"borrar",key});
}
async function destruirSala(){
 if(usarFirebase())await refSala().remove();
 else{localStorage.removeItem("cs-meta-"+sala);canal&&canal.postMessage({tipo:"panico"});}
 salaDestruida();
}
function salaDestruida(){
 if(sala){const c=sala;delete salasVivas[c];
  if(canalSalas)canalSalas.postMessage({tipo:"sala-cerrada",codigo:c});
  if(usarFirebase()&&db)db.ref("salasPublicas/"+c).remove();pintarSalas();}
 $('#sala').hidden=true;$('#inicio').hidden=false;$('#estado').textContent="Sin sala";
 $('#mensajes').innerHTML="";sala=null;clave="";llaves={};avisar("La sala se destruyó. No queda historial.");
}

// Presencia: solo 2 personas. Latido cada 3 s, caduca a los 8 s.
function latido(){
 const ahora=Date.now();
 if(usarFirebase()){refSala().child("presencia/"+idYo).set(ahora);refSala().child("presencia/"+idYo).onDisconnect().remove();}
 else{
  presencia=JSON.parse(localStorage.getItem("cs-pres-"+sala)||"{}");
  presencia[idYo]=ahora;
  for(const k in presencia)if(ahora-presencia[k]>8000)delete presencia[k];
  localStorage.setItem("cs-pres-"+sala,JSON.stringify(presencia));
 }
}
function cuantos(){const a=Date.now();return Object.values(presencia).filter(t=>a-t<8000).length;}

// ===== Entrar / crear =====
async function abrirSala(cod,esCreador){
 sala=cod;clave=$('#clave').value;apodo=$('#apodo').value.trim()||"Anónimo";
 if(!clave)return avisar("Pon una contraseña.");
 if(esCreador){
  const duracion=+($('#duracionSala')?$('#duracionSala').value:0)||0;meta={salt:b64(crypto.getRandomValues(new Uint8Array(16))),creada:Date.now(),ttl:+$('#ttl').value,capacidad:+($("#capacidad")?$("#capacidad").value:2)||2,duracion,vence:duracion?Date.now()+duracion*1000:0};
  meta.verificador=await cifrarCon(clave,"ok");
  await guardarMeta();
 }else{
  meta=await leerMeta(cod);
  if(!meta)return avisar("Esa sala no existe o ya se destruyó.");
  if(meta.vence&&Date.now()>=meta.vence){sala=cod;await destruirSala();return avisar("La sala venció y se borró para todos 🔥");}
  if(!meta.vence&&Date.now()-meta.creada>600000 && !meta.ocupada)return avisar("El código venció (10 minutos).");
  try{ if(await descifrarCon(clave,meta.verificador)!=="ok")throw 0; }
  catch(e){ return intentoFallido(cod); }
 }
 latido();
 if(cuantos()>(meta.capacidad||2)){avisar("La sala ya está llena ("+(meta.capacidad||2)+" personas).");return;}
 meta.ocupada=true;guardarMeta();
 escuchar();setInterval(latido,3000);
 $('#inicio').hidden=true;$('#sala').hidden=false;
 $('#tituloSala').textContent="Sala "+sala;
 $('#avatarSala').textContent=(apodo||"S").slice(0,1).toUpperCase();
 document.body.classList.add("en-sala");
 $('#codigoGrande').textContent=sala;
 $('#estado').textContent="Sala protegida"+(usarFirebase()?"":" (modo local: 2 pestañas)");
 $('#verifica').textContent="Verifica con la otra persona: "+await emojis();
 const enlace=location.origin+location.pathname+"?sala="+sala;
 $('#qr').innerHTML="";new QRCode($('#qr'),{text:enlace,width:110,height:110});
 $('#copiar').onclick=()=>{navigator.clipboard.writeText(enlace);avisar("Enlace copiado. La contraseña va aparte.");};
 const copiarCod=()=>{navigator.clipboard.writeText(sala);avisar("Código copiado: "+sala);};
 $('#copiarCodigo').onclick=copiarCod;$('#codigoGrande').onclick=copiarCod;
 if((meta.capacidad||2)>2)localStorage.setItem("cs-grupo-"+sala,"1");anunciarSala();pintarSalas();avisar(usarFirebase()?"Conectado en tiempo real.":"Modo local: abre otra pestaña y entra con el código.");
}
async function cifrarCon(pass,texto){const c=clave;clave=pass;const r=await cifrar(texto);clave=c;return r;}
async function descifrarCon(pass,m){const c=clave;clave=pass;try{return await descifrar(m);}finally{clave=c;}}
async function intentoFallido(cod){
 const k="cs-intentos-"+cod,n=(+localStorage.getItem(k)||0)+1;
 localStorage.setItem(k,n);
 if(n>=3){localStorage.removeItem(k);sala=cod;await destruirSala();avisar("3 intentos mal: la sala se destruyó.");}
 else avisar("Contraseña mal. Intento "+n+" de 3.");
}
$('#crear').onclick=()=>{if(usarFirebase()&&!db){firebase.initializeApp(FIREBASE_CONFIG);db=firebase.database();}abrirSala($('#crear').dataset.codigoFijo||codigoNuevo(),true);};
$('#entrar').onclick=()=>{if(usarFirebase()&&!db){firebase.initializeApp(FIREBASE_CONFIG);db=firebase.database();}
 const cod=$('#codigo').value.trim().toUpperCase();if(cod.length<6)return avisar("Escribe el código de 6 letras.");abrirSala(cod,false);};

// ===== QR en el inicio: mostrar y escanear =====
// El QR solo lleva el código de sala en el enlace. La contraseña
// NUNCA va en el QR: se comparte aparte, en persona o por otro medio.
let lectorQR=null;
function enlaceSala(cod){return location.origin+location.pathname+"?sala="+cod;}
$('#mostrarQR').onclick=()=>{
 let cod=$('#codigo').value.trim().toUpperCase();
 if(cod.length<6){cod=codigoNuevo();$('#codigo').value=cod;}
 $('#qrInicio').hidden=false;
 $('#qrInicioImg').innerHTML="";
 if(window.QRCode)new QRCode($('#qrInicioImg'),{text:enlaceSala(cod),width:190,height:190});
 else $('#qrInicioImg').textContent=enlaceSala(cod);
 $('#qrInicioTexto').innerHTML="Código de tu sala: <b>"+cod+"</b><br>La otra persona escanea este QR para entrar.<br>La contraseña va aparte, nunca en el QR.";
 avisar("QR listo. Al crear la sala usa este mismo código: "+cod);
 // Crear con este código para que el QR coincida con la sala real
 $('#crear').dataset.codigoFijo=cod;
};
async function detenerEscaner(){
 if(lectorQR){try{await lectorQR.stop();}catch(e){} lectorQR=null;}
 $('#lectorQR').hidden=true;$('#detenerQR').hidden=true;
}
$('#detenerQR').onclick=detenerEscaner;
$('#escanearQR').onclick=async()=>{
 if(!window.Html5Qrcode){avisar("No cargó el lector QR. Revisa tu internet o entra con el código.");return;}
 $('#lectorQR').hidden=false;$('#detenerQR').hidden=false;
 avisar("Apunta la cámara al QR de la sala…");
 lectorQR=new Html5Qrcode("lectorQR");
 try{
  await lectorQR.start({facingMode:"environment"},{fps:10,qrbox:{width:230,height:230}},
   async texto=>{
    let cod="";
    try{cod=new URL(texto).searchParams.get("sala")||"";}catch(e){}
    if(!cod){const m=texto.toUpperCase().match(/[A-Z2-9]{6}/);cod=m?m[0]:"";}
    await detenerEscaner();
    if(cod){$('#codigo').value=cod.toUpperCase();avisar("QR leído: sala "+cod.toUpperCase()+". Escribe la contraseña y toca Entrar con código.");$('#clave').focus();}
    else avisar("Ese QR no trae un código de sala válido.");
   },()=>{});
 }catch(e){
  await detenerEscaner();
  avisar("No se pudo abrir la cámara. Da permiso de cámara o entra con el código de 6 letras.");
 }
};

const salaURL=new URLSearchParams(location.search).get("sala");
if(salaURL)$('#codigo').value=salaURL.toUpperCase();

// ===== Mensajes =====
async function mandar(tipo,contenido){
 const cifrado=await cifrar(JSON.stringify({tipo,contenido,apodo}));
 const m={...cifrado,de:idYo,unaVez:$('#unaVez').checked,
   enviado:Date.now(),expira:meta.ttl?Date.now()+meta.ttl*1000:0,id:Math.random().toString(36).slice(2)};
 enviarCrudo(m);recibir(m);
}
function soloEmojis(t){
 if(typeof t!=="string")return false;
 const limpio=t.trim();if(!limpio)return false;
 try{
  const partes=[...new Intl.Segmenter("es",{granularity:"grapheme"}).segment(limpio)].map(s=>s.segment);
  return partes.length<=3&&partes.every(p=>/\p{Extended_Pictographic}/u.test(p));
 }catch(e){return limpio.length<=6&&/^[\p{Extended_Pictographic}\uFE0F\u200D]+$/u.test(limpio);}
}
async function recibir(m){
 if(!m||m.tipo==="panico")return m&&salaDestruida();
 if(m.tipo==="borrar")return quitar(m.key);
 if(m.tipo==="escribiendo"){if(m.de!==idYo)mostrarEscribiendo();return;}
 if(m.tipo==="aviso"){if(!$('#invisible').checked&&m.de!==idYo)avisar(m.texto);return;}
 if(m.expira&&Date.now()>=m.expira){borrarRemoto(m._key||m.id);quitar(m._key||m.id);return;} // vencido sin ver: no se muestra y se borra para todos
 if(vistos.has(m.id))return;vistos.add(m.id);
 let datos;try{datos=JSON.parse(await descifrar(m));}catch(e){return;}
 if(datos.tipo==="senal-llamada"){if(m.de!==idYo)recibirSenalLlamada(datos.contenido);return;}
 if(datos.tipo==="aviso-captura"){if(m.de!==idYo){avisar("⚠️ La otra persona intentó una captura de pantalla.");}return;}
 if(datos.tipo==="apodo-cambia"){if(m.de!==idYo)avisar("🎭 La otra persona ahora es "+datos.contenido);return;}
 if(window.__extrasRecibir&&window.__extrasRecibir(datos,m))return;
 if(datos.tipo==="reaccion"){const destino=document.querySelector(`[data-key="${datos.contenido}"]`);
  if(destino){let r=destino.querySelector(".reaccion");if(!r){r=document.createElement("span");r.className="reaccion";destino.appendChild(r);}
   r.textContent="❤️";r.classList.remove("pop");void r.offsetWidth;r.classList.add("pop");}return;}
 const div=document.createElement("div");
 div.className="msg"+(m.de===idYo?" mio":"");div.dataset.key=m._key||m.id;div.dataset.expira=m.expira||0;
 const pintar=()=>{
  div.innerHTML="<b></b><div class=\"cuerpo\"></div><span class=\"meta\"><small></small><span class=\"hora\"></span></span><div class=\"barra-vida\"></div>";
  div.querySelector(".hora").textContent=new Date().toLocaleTimeString("es-MX",{hour:"numeric",minute:"2-digit"})+(m.de===idYo?" ✓✓":"");
  if(m.de===idYo){const bx=document.createElement("button");bx.className="borrar";bx.textContent="✕";bx.title="Borrar para todos";
   bx.onclick=()=>pedirConfirmacion("¿Borrar este mensaje?","Se borra para los dos, al instante y sin dejar rastro.",()=>borrarMensaje(m._key||m.id));div.appendChild(bx);}
  div.querySelector("b").textContent=datos.apodo;
  const cuerpo=div.querySelector(".cuerpo");
  if(datos.tipo==="imagen"){const img=document.createElement("img");img.src=datos.contenido;cuerpo.appendChild(img);}
  else if(datos.tipo==="audio"){const au=document.createElement("audio");au.controls=true;au.src=datos.contenido;au.className="nota-voz";cuerpo.appendChild(au);
   const et=document.createElement("span");et.className="voz-etiqueta";et.textContent="🎤 Nota de voz encriptada";cuerpo.appendChild(et);}
  else if(datos.tipo==="ubicacion"&&datos.contenido&&isFinite(datos.contenido.lat)&&isFinite(datos.contenido.lon)){
   const u=datos.contenido,a=document.createElement("a");
   a.className="ubi-card";a.target="_blank";a.rel="noopener noreferrer";
   a.href="https://www.google.com/maps?q="+encodeURIComponent(u.lat+","+u.lon);
   a.innerHTML="<span class=\"ubi-pin\">📍</span><span><b>Ubicación compartida</b><small></small></span><span class=\"ubi-abrir\">Abrir mapa ›</span>";
   a.querySelector("small").textContent="Encriptada y efímera"+(u.precision?" · precisión ±"+Math.round(u.precision)+" m":"");
   cuerpo.appendChild(a);
  }
  else if(datos.tipo==="sticker"){const s=document.createElement("div");s.className="sticker-grande";s.textContent=datos.contenido;cuerpo.appendChild(s);}
  else if(datos.tipo==="gif"){const g=document.createElement("div");g.className="gif-animado";g.textContent=datos.contenido;cuerpo.appendChild(g);}
  else if(datos.tipo==="encuesta"&&window.__pintarEncuesta){window.__pintarEncuesta(cuerpo,datos.contenido,m);}
  else cuerpo.textContent=datos.contenido;
  if(datos.tipo==="texto"&&typeof datos.contenido==="string"&&datos.contenido){const bt=document.createElement("button");bt.className="traducir-btn";bt.type="button";bt.textContent="🌐 Traducir";bt.onclick=()=>window.__traducirTexto&&window.__traducirTexto(datos.contenido,cuerpo);cuerpo.appendChild(bt);}
  if(datos.contenido==="❤️")div.classList.add("corazon-grande");
  else if(datos.tipo==="texto"&&soloEmojis(datos.contenido))div.classList.add("emoji-grande");
 };
 if(m.unaVez&&m.de!==idYo){
  div.classList.add("una-vez-media");
  const etiqueta=datos.tipo==="imagen"?"👁 Ver foto una sola vez":datos.tipo==="audio"?"👁 Escuchar audio una sola vez":"👁 Ver una sola vez";
  div.innerHTML="<button></button>";div.querySelector("button").textContent=etiqueta;
  div.querySelector("button").onclick=()=>{pintar();div.oncontextmenu=e=>e.preventDefault();
   const au=div.querySelector("audio");
   if(au){au.onended=()=>borrarMensaje(m._key||m.id);setTimeout(()=>borrarMensaje(m._key||m.id),60000);}
   else setTimeout(()=>borrarMensaje(m._key||m.id),datos.tipo==="imagen"?10000:8000);};
 }else pintar();
 div.addEventListener("dblclick",()=>{mandar("reaccion",m._key||m.id);});
 let ultimoToque=0;div.addEventListener("touchend",()=>{const a=Date.now();
  if(a-ultimoToque<320)mandar("reaccion",m._key||m.id);ultimoToque=a;});
 quitarEscribiendo();$('#mensajes').appendChild(div);$('#mensajes').scrollTo({top:1e9,behavior:'smooth'});
}
function quitar(key){const d=document.querySelector(`[data-key="${key}"]`);if(!d||d.classList.contains("quemando"))return;
 d.style.maxHeight=d.offsetHeight+"px";requestAnimationFrame(()=>{d.classList.add("quemando");
 d.style.maxHeight="0";d.style.margin="0";d.style.paddingTop="0";d.style.paddingBottom="0";});
 setTimeout(()=>d.remove(),480);}
function borrarMensaje(key){borrarRemoto(key);quitar(key);avisar("Mensaje borrado para todos.");}
let accionConfirmada=null;
function pedirConfirmacion(titulo,texto,accion){$('#confirmarTitulo').textContent=titulo;$('#confirmarTexto').textContent=texto;
 accionConfirmada=accion;$('#confirmar').hidden=false;}
$('#confirmarNo').onclick=()=>{$('#confirmar').hidden=true;accionConfirmada=null;};
$('#confirmarSi').onclick=()=>{$('#confirmar').hidden=true;if(accionConfirmada)accionConfirmada();accionConfirmada=null;};
$('#confirmar').addEventListener("click",e=>{if(e.target.id==="confirmar")$('#confirmarNo').click();});
// Cuenta regresiva y quema al vencer
setInterval(()=>{
 document.querySelectorAll(".msg").forEach(d=>{
  const ex=+d.dataset.expira;if(!ex)return;
  const queda=Math.ceil((ex-Date.now())/1000),s=d.querySelector("small"),bv=d.querySelector(".barra-vida");
  const fmt=queda>=60?Math.floor(queda/60)+":"+String(queda%60).padStart(2,"0"):queda+" s";
  if(s)s.textContent=queda>0?"🔥 "+fmt:"";
  if(bv&&meta&&meta.ttl)bv.style.width=Math.max(0,Math.min(100,queda/meta.ttl*100))+"%";
  if(queda<=0){borrarRemoto(d.dataset.key);quitar(d.dataset.key);}
 });
 if(sala&&meta&&meta.vence&&Date.now()>=meta.vence){destruirSala();avisar("⏰ La sala cumplió su tiempo y se borró para todos.");return;}
 if(sala&&meta){const quedaSala=meta.vence?Math.max(0,Math.ceil((meta.vence-Date.now())/1000)):0;
  const fmtSala=quedaSala>=3600?Math.floor(quedaSala/3600)+" h "+Math.floor(quedaSala%3600/60)+" min":quedaSala>=60?Math.floor(quedaSala/60)+" min":quedaSala+" s";
  $('#vida').textContent=(meta.ttl?"⏳ mensajes "+(meta.ttl>=60?(meta.ttl/60)+" min":meta.ttl+" s"):"⏳ mensajes hasta cerrar")+(meta.vence?" · sala "+fmtSala:"");
  $('#participantes').textContent=(cuantos()>1?"en línea":"esperando a la otra persona")+" · 🔒 encriptado · "+cuantos()+" de 2";}
},500);

$('#enviar').onclick=()=>{const t=$('#texto').value.trim();if(!t)return;$('#texto').value="";mandar("texto",t);};
$('#texto').addEventListener("keydown",e=>{if(e.key==="Enter")$('#enviar').click();});
const alElegirFoto=e=>{
 const f=e.target.files[0];if(!f)return;
 const img=new Image();img.onload=()=>{
  const escala=Math.min(1,800/img.width),cv=document.createElement("canvas");
  cv.width=img.width*escala;cv.height=img.height*escala;
  cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
  mandar("imagen",cv.toDataURL("image/jpeg",.65)); // chica y encriptada
 };img.src=URL.createObjectURL(f);
};
$('#foto').onchange=alElegirFoto;
const cam=$('#camara');if(cam)cam.onchange=alElegirFoto;
$('#panico').onclick=()=>pedirConfirmacion("¿Borrar toda la sala?","Modo pánico: se destruye para los dos, sin historial.",destruirSala);
$('#cerrarSala').onclick=()=>pedirConfirmacion("¿Cerrar la sala?","Se cierra para todos y los mensajes desaparecen.",destruirSala);
$('#salir').onclick=()=>{salaDestruida();avisar("Saliste de la sala.");};
// Aviso si la otra persona cambia de pestaña (salvo modo invisible)
document.addEventListener("visibilitychange",()=>{
 if(sala&&document.hidden&&!$('#invisible').checked){
  const m={tipo:"aviso",de:idYo,texto:"⚠️ La otra persona cambió de pestaña."};
  if(usarFirebase())refSala().child("mensajes").push(m);else canal&&canal.postMessage(m);
 }
});
// Limpieza al cerrar: sin historial guardado
addEventListener("beforeunload",()=>{
 if(!sala)return;
 if(usarFirebase())refSala().child("presencia/"+idYo).remove();
 else{const p=JSON.parse(localStorage.getItem("cs-pres-"+sala)||"{}");delete p[idYo];
      localStorage.setItem("cs-pres-"+sala,JSON.stringify(p));}
 if(meta&&!meta.ttl)destruirSala();
});

// ===== Barra tipo WhatsApp: emojis, micrófono, volver, pánico =====
// Panel grande de emojis tipo Instagram/WhatsApp: categorías + buscador.
// Solo se guardan tus emojis recientes en TU navegador, nunca mensajes.
const EMOJI_CATS=[
 ["😀","Caritas",[["😀","feliz sonrisa"],["😁","feliz dientes"],["😂","risa llorar"],["🤣","risa carcajada"],["🥰","amor enamorado"],["😍","amor ojos corazon"],["😘","beso"],["😎","cool lentes"],["🤔","pensando duda"],["😐","serio"],["😴","sueño dormir"],["😢","triste llorar"],["😭","llorar mucho"],["😡","enojado"],["🥺","por favor triste"],["😱","miedo susto"],["🤯","explota cabeza"],["🥳","fiesta"],["😏","picaro"],["🙄","ojos vuelta"],["😬","nervios"],["🤫","secreto silencio"],["🫡","saludo"],["💀","muerto risa calavera"]]],
 ["👋","Gestos",[["👍","bien pulgar si"],["👎","mal pulgar no"],["👏","aplauso"],["🙏","gracias por favor"],["👋","hola saludo"],["✌️","paz victoria"],["🤙","llamame"],["👌","ok perfecto"],["🤝","acuerdo mano"],["💪","fuerza musculo"],["🫶","amor manos corazon"],["👀","ojos mirando"],["🧠","cerebro"],["👑","corona rey reina"]]],
 ["❤️","Corazones",[["❤️","corazon rojo amor"],["🧡","corazon naranja"],["💛","corazon amarillo"],["💚","corazon verde"],["💙","corazon azul"],["💜","corazon morado"],["🖤","corazon negro"],["🤍","corazon blanco"],["💖","corazon brillo"],["💔","corazon roto"],["🔥","fuego"],["✨","brillo estrellas"],["⭐","estrella"],["🌙","luna"],["⚡","rayo"],["💥","explosion"]]],
 ["🐶","Animales",[["🐶","perro"],["🐱","gato"],["🦊","zorro"],["🐼","panda"],["🐸","rana"],["🦁","leon"],["🐯","tigre"],["🦄","unicornio"],["🐙","pulpo"],["🦋","mariposa"],["🌸","flor sakura"],["🌹","rosa"],["🌻","girasol"],["🍓","fresa"],["🍑","durazno"],["🥑","aguacate"]]],
 ["🍔","Comida",[["🍔","hamburguesa"],["🍕","pizza"],["🌮","taco"],["🍟","papas"],["🍿","palomitas"],["🍩","dona"],["🍰","pastel"],["🍦","helado"],["☕","cafe"],["🧋","boba te"],["🥤","refresco"],["🍺","cerveza"]]],
 ["⚽","Actividades",[["⚽","futbol"],["🏀","basquet"],["🎮","videojuego control"],["🎧","audifonos musica"],["🎵","musica nota"],["🎸","guitarra"],["🎉","fiesta celebracion"],["🎁","regalo"],["🏆","trofeo ganar"],["🚀","cohete"],["✈️","avion viaje"],["🚗","carro auto"],["📍","ubicacion mapa pin"],["🏠","casa"],["📱","telefono celular"],["💻","computadora laptop"]]],
 ["🔒","Símbolos",[["🔒","candado seguro secreto"],["🔓","candado abierto"],["🔐","candado llave"],["🛡️","escudo proteccion"],["✅","si correcto palomita"],["❌","no error equis"],["❓","pregunta duda"],["❗","importante"],["💯","cien perfecto"],["♾️","infinito"],["☮️","paz"],["💤","sueño dormir zzz"]]]
];
let emojiCat=0;
function recientesEmoji(){try{return JSON.parse(localStorage.getItem("cs-emojis-recientes")||"[]");}catch(e){return[];}}
function pintarEmojis(){
 const q=($('#buscarEmoji').value||"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 const cats=$('#emojiCats'),grid=$('#emojiGrid');cats.innerHTML="";grid.innerHTML="";
 EMOJI_CATS.forEach((c,i)=>{const b=document.createElement("button");b.type="button";b.textContent=c[0];
  b.title=c[1];b.className=i===emojiCat&&!q?"activo":"";
  b.onclick=()=>{emojiCat=i;$('#buscarEmoji').value="";pintarEmojis();};cats.appendChild(b);});
 let lista;
 if(q){lista=EMOJI_CATS.flatMap(c=>c[2]).filter(([e,k])=>(e+" "+k).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().includes(q));}
 else{const rec=recientesEmoji().map(e=>[e,"reciente"]);
  lista=emojiCat===0&&rec.length?[...rec,...EMOJI_CATS[0][2].filter(([e])=>!rec.some(r=>r[0]===e))]:EMOJI_CATS[emojiCat][2];}
 if(!lista.length){grid.innerHTML='<p class="emoji-vacio">No encontré ese emoji 😅 Prueba: corazón, fuego, gato…</p>';return;}
 lista.forEach(([e])=>{const b=document.createElement("button");b.type="button";b.textContent=e;b.title=e;
  b.onclick=()=>insertarEmoji(e);grid.appendChild(b);});
}
function insertarEmoji(e){
 const t=$('#texto'),ini=t.selectionStart??t.value.length,fin=t.selectionEnd??ini;
 t.value=t.value.slice(0,ini)+e+t.value.slice(fin);
 const pos=ini+e.length;t.focus();t.setSelectionRange(pos,pos);
 const rec=[e,...recientesEmoji().filter(x=>x!==e)].slice(0,16);
 localStorage.setItem("cs-emojis-recientes",JSON.stringify(rec));
 t.dispatchEvent(new Event("input",{bubbles:true}));
}
$('#btnEmoji').onclick=()=>{const p=$('#emojis');p.hidden=!p.hidden;if(!p.hidden){pintarEmojis();}};
$('#buscarEmoji').addEventListener("input",pintarEmojis);
pintarEmojis();
// Ubicación encriptada y efímera: solo se manda si tú tocas 📍 y das permiso.
// Viaja cifrada igual que un mensaje y se borra sola con el tiempo de la sala.
$('#btnUbi').onclick=()=>{
 if(!sala)return avisar("Primero entra a una sala 📍");
 if(!navigator.geolocation)return avisar("Tu navegador no deja compartir ubicación aquí 📍");
 avisar("Buscando tu ubicación… 📍");
 navigator.geolocation.getCurrentPosition(
  pos=>{
   mandar("ubicacion",{lat:+pos.coords.latitude.toFixed(6),lon:+pos.coords.longitude.toFixed(6),precision:pos.coords.accuracy||0});
   avisar("Ubicación encriptada enviada 📍🔒 Se borra sola.");
  },
  err=>{
   if(err&&err.code===1)avisar("No diste permiso de ubicación. Actívalo en el candado del navegador si quieres mandarla 📍");
   else if(err&&err.code===3)avisar("La ubicación tardó demasiado. Inténtalo otra vez 📍");
   else avisar("No se pudo obtener tu ubicación. Revisa tu GPS o internet 📍");
  },
  {enableHighAccuracy:true,timeout:12000,maximumAge:30000});
};
// Nota de voz encriptada y efímera: se graba, se cifra igual que un
// mensaje y se borra sola con el mismo tiempo de la sala.
let grabadora=null,partesAudio=[],timerAudio=null;
$('#btnMic').onclick=async()=>{
 const btn=$('#btnMic');
 if(grabadora&&grabadora.state==="recording"){grabadora.stop();return;}
 if(!navigator.mediaDevices||!window.MediaRecorder){
  avisar("Tu navegador no deja grabar audio aquí. Escribe o manda una imagen 📷");return;}
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  partesAudio=[];grabadora=new MediaRecorder(stream);
  grabadora.ondataavailable=e=>{if(e.data.size)partesAudio.push(e.data);};
  grabadora.onstop=()=>{
   clearTimeout(timerAudio);stream.getTracks().forEach(t=>t.stop());
   btn.classList.remove("grabando");btn.textContent="🎤";
   const blob=new Blob(partesAudio,{type:grabadora.mimeType||"audio/webm"});
   if(blob.size>800000){avisar("La nota quedó muy larga. Graba una más corta 🎤");return;}
   const lector=new FileReader();
   lector.onload=()=>mandar("audio",lector.result);
   lector.readAsDataURL(blob);
   avisar("Nota de voz encriptada enviada 🎤🔒");
  };
  grabadora.start();btn.classList.add("grabando");btn.textContent="⏹️";
  avisar("Grabando… toca ⏹️ para enviar (máx. 60 s)");
  timerAudio=setTimeout(()=>{if(grabadora.state==="recording")grabadora.stop();},60000);
 }catch(e){avisar("No se pudo abrir el micrófono. Da permiso de micrófono e inténtalo otra vez 🎤");}
};
$('#btnCorazon').onclick=()=>mandar("texto","❤️");
$('#volver').onclick=()=>$('#salir').click();
$('#btnPanicoTop').onclick=()=>$('#panico').click();
$('#btnQRsala').onclick=()=>{const d=$('#infoSala');d.open=!d.open;if(d.open)d.scrollIntoView({behavior:"smooth"});};

// ===== Lista de salas tipo WhatsApp Web (ejemplos genéricos) =====
const salasEjemplo=[
 {codigo:"",nombre:"Sala privada",ultimo:"🔒 Mensaje encriptado · se borra solo",hora:"ahora",noLeidos:2,fav:true,grupo:false},
 {codigo:"",nombre:"Sala efímera",ultimo:"🔥 Los mensajes desaparecen",hora:"5 min",noLeidos:0,fav:false,grupo:false},
 {codigo:"",nombre:"Grupo secreto",ultimo:"👥 Solo con código y contraseña",hora:"ayer",noLeidos:0,fav:true,grupo:true}];
let filtroSala="todos";
const salasVivas={}; // codigo -> {personas, ts} (antes de pintarSalas, si no truena)
function salasGuardadas(){const out=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);
 if(k&&k.startsWith("cs-meta-"))out.push({codigo:k.slice(8),nombre:"Sala "+k.slice(8),ultimo:"🔒 Toca y escribe la contraseña",hora:"",noLeidos:0,fav:false,grupo:localStorage.getItem("cs-grupo-"+k.slice(8))==="1"});}return out;}
function pintarSalas(){const q=($('#buscarSala').value||"").toLowerCase();const caja=$('#listaSalas');caja.innerHTML="";
 [...Object.keys(salasVivas).map(c=>({codigo:c,nombre:"Sala "+c,
  ultimo:"🟢 En línea ahora · "+Object.keys(salasVivas[c].personas).length+" en la sala"+(salasVivas[c].vence?" · vence en "+Math.max(0,Math.ceil((salasVivas[c].vence-Date.now())/3600000))+" h 🔥":"")+" · toca y escribe la contraseña",
  hora:"ahora",noLeidos:0,fav:false,grupo:false,viva:true})),
 ...salasGuardadas().filter(s=>!salasVivas[s.codigo])].filter(s=>(!q||s.nombre.toLowerCase().includes(q)||s.codigo.toLowerCase().includes(q))
 &&(filtroSala==="todos"||(filtroSala==="noleidos"&&s.noLeidos>0)||(filtroSala==="favoritos"&&s.fav)||(filtroSala==="grupos"&&s.grupo)))
 .forEach(s=>{const b=document.createElement("button");b.className="sala-item"+(s.codigo&&s.codigo===sala?" activa":"");
  b.innerHTML=`<span class="sala-avatar">${s.nombre[0]}${s.viva?'<span class="en-linea"></span>':""}</span><span class="sala-info"><b></b><span></span></span><span class="sala-meta">${s.hora}${s.noLeidos?`<br><span class="no-leidos">${s.noLeidos}</span>`:""}</span>`;
  b.querySelector("b").textContent=s.nombre;b.querySelector(".sala-info span").textContent=s.ultimo;
  b.onclick=()=>{document.body.classList.add("ver-inicio");if(s.codigo)$('#codigo').value=s.codigo;
   avisar(s.codigo?"Sala "+s.codigo+": escribe la contraseña y toca Entrar.":"Crea tu sala o entra con un código.");$('#clave').focus();};
  caja.appendChild(b);});
 if(!caja.children.length)caja.innerHTML='<p class="lista-nota">Todavía no hay salas creadas. Cuando alguien cree una, aparece aquí al instante 🟢</p>';}
$('#buscarSala').addEventListener("input",pintarSalas);
document.querySelectorAll(".filtros button").forEach(b=>b.onclick=()=>{filtroSala=b.dataset.f;
 document.querySelectorAll(".filtros button").forEach(x=>x.classList.toggle("activo",x===b));pintarSalas();});
$('#nuevaSala').onclick=()=>{document.body.classList.add("ver-inicio");$('#apodo').focus();avisar("Crea tu sala nueva 🔒");};
pintarSalas();

// Puntitos de "escribiendo…" (sin contenido, respeta modo invisible)
let timerEscribiendo=null,ultimoAvisoEscribiendo=0;
function mostrarEscribiendo(){let d=$('#escribiendo');if(!d){d=document.createElement('div');d.id='escribiendo';d.className='escribiendo';d.innerHTML='<span></span><span></span><span></span>';$('#mensajes').appendChild(d);}
 $('#mensajes').scrollTo({top:1e9,behavior:'smooth'});clearTimeout(timerEscribiendo);timerEscribiendo=setTimeout(quitarEscribiendo,2600);}
function quitarEscribiendo(){const d=$('#escribiendo');if(d)d.remove();}
$('#texto').addEventListener('input',()=>{const ahora=Date.now();if(ahora-ultimoAvisoEscribiendo<1500||$('#invisible').checked)return;
 ultimoAvisoEscribiendo=ahora;if(canal)canal.postMessage({tipo:'escribiendo',de:idYo});});

// ===== Tu diseño es solo tuyo: se guarda en TU navegador, no afecta a la otra persona =====
function aplicarTema(t){document.body.dataset.tema=t;localStorage.setItem("cs-tema",t);
 document.querySelectorAll(".temas button").forEach(b=>b.classList.toggle("activo",b.dataset.tema===t));}
document.querySelector(".temas").addEventListener("click",e=>{const b=e.target.closest("button[data-tema]");if(!b)return;aplicarTema(b.dataset.tema);avisar("Diseño cambiado solo para ti 🎨");});
// Solo dos diseños: neón y sakura. Si había otro guardado, se pasa a neón.
const temaGuardado=localStorage.getItem("cs-tema");
aplicarTema(["neon","sakura"].includes(temaGuardado)?temaGuardado:(localStorage.getItem("cs-genero")==="mujer"?"sakura":"neon"));
// Bienvenida: pregunta hombre/mujer solo para sugerir diseño; se puede cambiar después
document.querySelectorAll("[data-genero]").forEach(b=>{
 if(localStorage.getItem("cs-genero")===b.dataset.genero)b.classList.add("activo");
 b.onclick=()=>{localStorage.setItem("cs-genero",b.dataset.genero);
  document.querySelectorAll("[data-genero]").forEach(x=>x.classList.toggle("activo",x===b));
  aplicarTema(b.dataset.genero==="mujer"?"sakura":"neon");
  avisar(b.dataset.genero==="mujer"?"Diseño Sakura rosa 🌸 Puedes cambiarlo cuando quieras":"Diseño Neón hacker 💚 Puedes cambiarlo cuando quieras");};});

// ===== Lista de salas EN TIEMPO REAL =====
// Si dos personas usan la página, sus salas salen en la lista de ambos.
// Solo viaja el código y que está en línea: NUNCA mensajes ni contraseñas.
let canalSalas=null;
function registrarViva(codigo,de,vence){
 if(!codigo)return;const ahora=Date.now();
 if(!salasVivas[codigo])salasVivas[codigo]={personas:{},ts:ahora};
 salasVivas[codigo].personas[de]=ahora;salasVivas[codigo].ts=ahora;if(vence)salasVivas[codigo].vence=vence;pintarSalas();}
function anunciarSala(){
 if(!sala)return;registrarViva(sala,idYo,meta&&meta.vence);
 const m={tipo:"sala-activa",codigo:sala,de:idYo,vence:meta?meta.vence:0};
 if(canalSalas)canalSalas.postMessage(m);
 if(usarFirebase()&&db)db.ref("salasPublicas/"+sala).set({codigo:sala,ts:Date.now(),vence:meta?meta.vence:0});
}
function iniciarListaTiempoReal(){
 if(window.BroadcastChannel){
  canalSalas=new BroadcastChannel("chat-secreto-salas");
  canalSalas.onmessage=e=>{const m=e.data||{};
   if(m.tipo==="sala-activa")registrarViva(m.codigo,m.de,m.vence);
   if(m.tipo==="quien-esta")anunciarSala();
   if(m.tipo==="sala-cerrada"){delete salasVivas[m.codigo];pintarSalas();}};
  canalSalas.postMessage({tipo:"quien-esta",de:idYo});
 }
 if(FIREBASE_CONFIG&&window.firebase){
  if(!db){firebase.initializeApp(FIREBASE_CONFIG);db=firebase.database();}
  db.ref("salasPublicas").on("value",s=>{const v=s.val()||{};
   Object.keys(v).forEach(c=>{if(v[c].vence&&Date.now()>=v[c].vence){db.ref("salasPublicas/"+c).remove();db.ref("salas/"+c).remove();delete salasVivas[c];}else registrarViva(c,"firebase",v[c].vence);});pintarSalas();});
 }
 setInterval(()=>{const ahora=Date.now();let cambio=false;
  for(const c in salasVivas){for(const p in salasVivas[c].personas)
   if(ahora-salasVivas[c].personas[p]>9000){delete salasVivas[c].personas[p];cambio=true;}
   if(!Object.keys(salasVivas[c].personas).length){delete salasVivas[c];cambio=true;}}
  if(cambio)pintarSalas();anunciarSala();},4000);
}
iniciarListaTiempoReal();

// ===== Pantalla de bienvenida / anuncio =====
// Se muestra siempre al entrar o recargar; no se guarda una marca que la oculte.
(function(){
 const v=$('#bienvenida'); if(!v)return;
 localStorage.removeItem('cs-bienvenida-vista');
 v.hidden=false;
 const cerrar=()=>{v.classList.add('saliendo');
  setTimeout(()=>{v.hidden=true;v.classList.remove('saliendo');},450);};
 $('#entrarBienvenida').onclick=cerrar;
 $('#saltarBienvenida').onclick=cerrar;
 const ver=$('#verBienvenida'); if(ver)ver.onclick=()=>{v.hidden=false;};
})();

// ===== Modo discreto , PIN, bloqueo, captura, llamada, nombres falsos =====
(function(){
 const tituloReal="Chat Secreto";
 const favicon=$('#favicon');
 const ponerFavicon=e=>{if(favicon)favicon.href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>"+e+"</text></svg>";};
 const discretoArmado=()=>localStorage.getItem("cs-discreto")==="1";
 async function hashPIN(pin){const h=await crypto.subtle.digest("SHA-256",enc.encode("cs-pin:"+pin));return b64(h);}
 const hayPIN=()=>!!localStorage.getItem("cs-pin-hash");
 function estadoDiscreto(){
   const el=$('#discretoEstado');
   if(el)el.textContent=(discretoArmado()?"Discreto activado · pestaña como Notas · ":"")+(hayPIN()?"PIN puesto":"Sin PIN")+" · Esc = salir a Google";
   if(discretoArmado()){document.title="Notas";ponerFavicon("📝");}
 }
 function salirNeutro(){location.replace("https://www.google.com");}
 function alternarDiscreto(){
   const activo=!discretoArmado();
   localStorage.setItem("cs-discreto",activo?"1":"0");
   if(activo){document.title="Notas";ponerFavicon("📝");avisar("🙈 Modo discreto: la pestaña dice Notas. Esc sale a Google.");}
   else{document.title=tituloReal;ponerFavicon("🔒");avisar("Modo discreto apagado.");}
   estadoDiscreto();
 }
 $('#btnDiscreto').onclick=alternarDiscreto;
 const top=$('#btnDiscretoTop');if(top)top.onclick=salirNeutro;
 $('#bloqueoDiscreto').onclick=salirNeutro;
 // PIN opcional
 $('#btnPIN').onclick=async()=>{
   if(hayPIN()){
     const actual=prompt("Escribe tu PIN actual para cambiarlo o quitarlo:");
     if(actual===null)return;
     if((await hashPIN(actual))!==localStorage.getItem("cs-pin-hash"))return avisar("PIN mal.");
     const nuevo=prompt("PIN nuevo de 4 a 8 números. Déjalo vacío para quitarlo:");
     if(nuevo===null)return;
     if(!nuevo){localStorage.removeItem("cs-pin-hash");avisar("PIN quitado.");}
     else if(/^\d{4,8}$/.test(nuevo)){localStorage.setItem("cs-pin-hash",await hashPIN(nuevo));avisar("PIN cambiado 🔢");}
     else avisar("El PIN debe tener 4 a 8 números.");
   }else{
     const nuevo=prompt("Crea tu PIN de 4 a 8 números:");
     if(nuevo===null)return;
     if(/^\d{4,8}$/.test(nuevo)){localStorage.setItem("cs-pin-hash",await hashPIN(nuevo));avisar("PIN puesto 🔢");}
     else avisar("El PIN debe tener 4 a 8 números.");
   }
   estadoDiscreto();
 };
 // Bloqueo al cambiar de pestaña / volver
 let bloqueadoPorPestana=false;
 function mostrarBloqueo(motivo){
   bloqueadoPorPestana=true;document.body.classList.add("bloqueado");$('#bloqueo').hidden=false;
   $('#bloqueoTitulo').textContent=hayPIN()?"Escribe tu PIN":"Pausado";
   $('#bloqueoTexto').textContent=motivo||"La página se bloqueó al cambiar de pestaña.";
   $('#pinEntrada').style.display=hayPIN()?"":"none";$('#pinEntrada').value="";
   document.title=discretoArmado()?"Notas":tituloReal; // sin contenido ni avisos en la pestaña
   if(discretoArmado())ponerFavicon("📝");
 }
 async function desbloquear(){
   if(hayPIN()&&(await hashPIN($('#pinEntrada').value))!==localStorage.getItem("cs-pin-hash")){
     $('#bloqueoTexto').textContent="PIN mal. Inténtalo otra vez.";return;
   }
   bloqueadoPorPestana=false;$('#bloqueo').hidden=true;document.body.classList.remove("bloqueado");
   document.title=tituloReal;ponerFavicon("🔒");
 }
 $('#desbloquear').onclick=desbloquear;
 $('#pinEntrada').addEventListener("keydown",e=>{if(e.key==="Enter")desbloquear();});
 document.addEventListener("visibilitychange",()=>{
   if(document.hidden){document.title=discretoArmado()?"Notas":tituloReal;if(discretoArmado())ponerFavicon("📝");}
   else if(bloqueadoPorPestana||hayPIN()||discretoArmado())mostrarBloqueo();
   if(document.hidden)bloqueadoPorPestana=true;
 });
 addEventListener("blur",()=>{if(sala)bloqueadoPorPestana=true;});
 document.addEventListener("keydown",e=>{
   if(e.key==="Escape"){e.preventDefault();salirNeutro();}
   const captura=e.key==="PrintScreen"||((e.metaKey||e.ctrlKey)&&e.shiftKey&&/^[sS]$/.test(e.key));
   if(captura&&sala&&!$('#invisible').checked){mandar("aviso-captura","captura");avisar("📸 Aviso de captura enviado a la otra persona.");}
 });
 // Sin notificaciones con contenido: nunca se pide permiso ni se muestra texto de mensajes.
 if("Notification" in window&&Notification.permission==="granted"){/* no usar: discreto total */}
 // Nombre falso de sala (solo en tu navegador)
 function aplicarNombreFalso(){
   const nombre=($('#nombreFalso').value||"").trim();
   if(nombre)localStorage.setItem("cs-nombre-falso",nombre);else localStorage.removeItem("cs-nombre-falso");
   if(sala)$('#tituloSala').textContent=nombre||("Sala "+sala);
   avisar(nombre?"Nombre falso puesto: "+nombre+" 🎭 Solo se ve en tu pantalla.":"Nombre falso quitado.");
 }
 const btnNF=$('#aplicarNombreFalso');if(btnNF)btnNF.onclick=aplicarNombreFalso;
 const nfGuardado=localStorage.getItem("cs-nombre-falso")||"";
 if(nfGuardado&&$('#nombreFalso'))$('#nombreFalso').value=nfGuardado;
 setInterval(()=>{if(sala&&nfGuardado&&$('#tituloSala').textContent.startsWith("Sala "))$('#tituloSala').textContent=nfGuardado;},800);
 // Apodos que cambian solos
 const APODOS=["Luna 🌙","Zorro 🦊","Nube ☁️","Río 🌊","Estrella ⭐","Sakura 🌸","Trueno ⚡","Cometa 🚀","Gato 🐱","Fuego 🔥"];
 setInterval(()=>{
   const chk=$('#apodosCambian');
   if(!sala||!chk||!chk.checked)return;
   apodo=APODOS[Math.floor(Math.random()*APODOS.length)];
   $('#avatarSala').textContent=apodo.slice(0,1);
   mandar("apodo-cambia",apodo);avisar("🎭 Tu apodo ahora es "+apodo);
 },60000);
 const chkAp=$('#apodosCambian');
 if(chkAp)chkAp.onchange=()=>{if(chkAp.checked&&sala){apodo=APODOS[Math.floor(Math.random()*APODOS.length)];mandar("apodo-cambia",apodo);avisar("🎭 Apodos que cambian: ahora eres "+apodo+" (cambia cada minuto)");}};
 // ===== Llamada de voz WebRTC (señalización cifrada por la sala) =====
 let pc=null,streamLocal=null,llamadaId=null,ofertaPendiente=null,colaICE=[];
 function estadoLlamada(t){$('#llamadaEstado').textContent=t;}
 async function crearPC(){
   pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
   streamLocal=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
   streamLocal.getTracks().forEach(tr=>pc.addTrack(tr,streamLocal));
   pc.ontrack=e=>{$('#audioRemoto').srcObject=e.streams[0];estadoLlamada("En llamada · encriptada 🔒");};
   pc.onicecandidate=e=>{if(e.candidate)mandar("senal-llamada",{kind:"ice",id:llamadaId,candidate:e.candidate.toJSON()});};
   pc.onconnectionstatechange=()=>{if(["disconnected","failed","closed"].includes(pc.connectionState))estadoLlamada("Llamada terminada.");};
 }
 function cerrarLlamada(avisarOtro){
   if(avisarOtro&&sala&&llamadaId)mandar("senal-llamada",{kind:"fin",id:llamadaId});
   if(pc){try{pc.close();}catch(e){}pc=null;}
   if(streamLocal){streamLocal.getTracks().forEach(t=>t.stop());streamLocal=null;}
   $('#audioRemoto').srcObject=null;$('#llamada').hidden=true;ofertaPendiente=null;colaICE=[];llamadaId=null;
 }
 window.recibirSenalLlamada=async function(s){
   if(!s)return;
   if(s.kind==="oferta"){
     llamadaId=s.id;ofertaPendiente=s;
     $('#llamada').hidden=false;$('#llamadaTitulo').textContent="Llamada entrante 📞";
     estadoLlamada("Te están llamando · voz encriptada 🔒");$('#aceptarLlamada').style.display="";
     return;
   }
   if(s.kind==="respuesta"&&pc){await pc.setRemoteDescription(s.sdp);for(const c of colaICE)await pc.addIceCandidate(c).catch(()=>{});colaICE=[];estadoLlamada("En llamada · encriptada 🔒");return;}
   if(s.kind==="ice"){
     if(pc&&pc.remoteDescription)await pc.addIceCandidate(s.candidate).catch(()=>{});
     else colaICE.push(s.candidate);
     return;
   }
   if(s.kind==="fin"){avisar("📵 La otra persona colgó.");cerrarLlamada(false);}
 };
 const btnLlamada=$('#btnLlamada');
 if(btnLlamada)btnLlamada.onclick=async()=>{
   if(!sala)return avisar("Primero entra a una sala 📞");
   if(!navigator.mediaDevices||!window.RTCPeerConnection)return avisar("Tu navegador no deja llamadas de voz aquí 📞");
   try{
     llamadaId=Math.random().toString(36).slice(2);
     await crearPC();
     const oferta=await pc.createOffer();await pc.setLocalDescription(oferta);
     $('#llamada').hidden=false;$('#llamadaTitulo').textContent="Llamando… 📞";
     estadoLlamada("Esperando que conteste · encriptada 🔒");$('#aceptarLlamada').style.display="none";
     await mandar("senal-llamada",{kind:"oferta",id:llamadaId,sdp:pc.localDescription.toJSON()});
   }catch(e){avisar("No se pudo abrir el micrófono. Da permiso e inténtalo otra vez 🎤");cerrarLlamada(false);}
 };
 $('#aceptarLlamada').onclick=async()=>{
   if(!ofertaPendiente)return;
   try{
     await crearPC();
     await pc.setRemoteDescription(ofertaPendiente.sdp);
     for(const c of colaICE)await pc.addIceCandidate(c).catch(()=>{});colaICE=[];
     const respuesta=await pc.createAnswer();await pc.setLocalDescription(respuesta);
     await mandar("senal-llamada",{kind:"respuesta",id:llamadaId,sdp:pc.localDescription.toJSON()});
     $('#llamadaTitulo').textContent="En llamada 📞";estadoLlamada("En llamada · encriptada 🔒");
     $('#aceptarLlamada').style.display="none";ofertaPendiente=null;
   }catch(e){avisar("No se pudo contestar. Revisa el permiso de micrófono 🎤");cerrarLlamada(true);}
 };
 $('#colgarLlamada').onclick=()=>{cerrarLlamada(true);avisar("Llamada terminada 📵");};
 estadoDiscreto();
 if(hayPIN())mostrarBloqueo("Escribe tu PIN para entrar.");
})();

// ===== Extras: programados, traductor, stickers/GIFs, encuestas, historias, juego, copia cifrada =====
(function(){
 const panel=$('#extrasPanel');
 const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 function abrirPanel(html){panel.innerHTML=html;panel.hidden=false;}
 function cerrarPanel(){panel.hidden=true;panel.innerHTML="";}
 document.querySelectorAll("[data-extra]").forEach(b=>b.onclick=()=>{
   const k=b.dataset.extra;
   if(!panel.hidden&&panel.dataset.k===k)return cerrarPanel();
   panel.dataset.k=k;
   if(k==="programar")panelProgramar();
   else if(k==="traductor")panelTraductor();
   else if(k==="stickers")panelStickers();
   else if(k==="encuesta")panelEncuesta();
   else if(k==="juego")panelJuego();
   else if(k==="copia")panelCopia();
 });
 const necesitaSala=()=>{if(sala)return true;avisar("Primero entra a una sala 🔒");return false;};

 // --- Mensajes programados (solo salen si la página sigue abierta en esa sala) ---
 const leerProg=()=>{try{return JSON.parse(localStorage.getItem("cs-programados")||"[]");}catch(e){return[];}};
 const guardarProg=a=>localStorage.setItem("cs-programados",JSON.stringify(a));
 function panelProgramar(){
   const lista=leerProg();
   abrirPanel(`<b>⏰ Mensaje programado</b>
    <p class="nota">Escribe el mensaje abajo en el chat, elige hora y toca Programar. Solo se manda si esta página sigue abierta en esta sala a esa hora.</p>
    <div class="extras-fila"><input type="datetime-local" id="progCuando"><button class="mini" id="progGuardar" type="button">Programar</button></div>
    <div id="progLista">${lista.length?lista.map((p,i)=>`<div class="extras-item"><span>⏰ ${esc(new Date(p.cuando).toLocaleString("es-MX"))} · sala ${esc(p.sala)}<br>${esc(p.texto)}</span><button class="mini" data-prog-borrar="${i}" type="button">✕</button></div>`).join(""):'<p class="nota">No hay mensajes programados.</p>'}</div>`);
   const inp=$('#progCuando');const d=new Date(Date.now()+5*60000);d.setSeconds(0,0);
   inp.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
   $('#progGuardar').onclick=()=>{
     if(!necesitaSala())return;
     const texto=$('#texto').value.trim();if(!texto)return avisar("Escribe primero el mensaje en el chat ⏰");
     const cuando=new Date(inp.value).getTime();if(!cuando||cuando<Date.now())return avisar("Elige una hora que todavía no pase ⏰");
     const a=leerProg();a.push({cuando,texto,sala});guardarProg(a);$('#texto').value="";
     avisar("⏰ Programado para "+new Date(cuando).toLocaleString("es-MX"));panelProgramar();
   };
   panel.querySelectorAll("[data-prog-borrar]").forEach(x=>x.onclick=()=>{const a=leerProg();a.splice(+x.dataset.progBorrar,1);guardarProg(a);panelProgramar();});
 }
 setInterval(()=>{
   const a=leerProg();if(!a.length)return;const ahora=Date.now();let cambio=false;
   const quedan=[];
   for(const p of a){
     if(p.cuando<=ahora&&sala&&p.sala===sala){mandar("texto",p.texto);avisar("⏰ Mensaje programado enviado.");cambio=true;}
     else if(p.cuando<=ahora-3600000){cambio=true;} // vencido hace 1 h sin abrir la sala: se descarta
     else quedan.push(p);
   }
   if(cambio)guardarProg(quedan);
 },10000);

 // --- Traductor (servicio gratis MyMemory: el texto sale a ese servicio, no va encriptado ahí) ---
 const IDIOMAS=[["es","Español"],["en","Inglés"],["pt","Portugués"],["fr","Francés"],["de","Alemán"],["it","Italiano"],["ja","Japonés"],["ko","Coreano"],["zh","Chino"]];
 async function traducir(texto,de,a){
   const r=await fetch("https://api.mymemory.translated.net/get?q="+encodeURIComponent(texto.slice(0,450))+"&langpair="+de+"|"+a);
   const j=await r.json();const t=j&&j.responseData&&j.responseData.translatedText;
   if(!t)throw new Error("sin traducción");return t;
 }
 window.__traducirTexto=async(texto,cuerpo)=>{
   const destino=localStorage.getItem("cs-idioma")||"es";
   avisar("🌐 Traduciendo…");
   try{const t=await traducir(texto,destino==="es"?"en":"es",destino);
     let d=cuerpo.querySelector(".traduccion");if(!d){d=document.createElement("div");d.className="traduccion";cuerpo.appendChild(d);}
     d.textContent="🌐 "+t;avisar("🌐 Traducido. Ojo: el traductor es un servicio externo.");
   }catch(e){avisar("🌐 No se pudo traducir. Revisa tu internet.");}
 };
 function panelTraductor(){
   abrirPanel(`<b>🌐 Traductor en el chat</b>
    <p class="nota">Traduce lo que escribiste o toca “Traducir” en un mensaje. Usa un servicio gratis externo: ese texto sale de la sala para traducirse.</p>
    <div class="extras-fila"><label>Traducir a <select id="tradIdioma">${IDIOMAS.map(([c,n])=>`<option value="${c}">${n}</option>`).join("")}</select></label>
    <button class="mini" id="tradBtn" type="button">Traducir lo que escribí</button></div>`);
   const sel=$('#tradIdioma');sel.value=localStorage.getItem("cs-idioma")||"en";
   sel.onchange=()=>localStorage.setItem("cs-idioma",sel.value);
   $('#tradBtn').onclick=async()=>{
     const t=$('#texto').value.trim();if(!t)return avisar("Escribe algo primero 🌐");
     localStorage.setItem("cs-idioma",sel.value);avisar("🌐 Traduciendo…");
     try{$('#texto').value=await traducir(t,sel.value==="es"?"en":"es",sel.value);avisar("🌐 Listo, ya puedes enviarlo.");}
     catch(e){avisar("🌐 No se pudo traducir. Revisa tu internet.");}
   };
 }

 // --- Stickers y GIFs básicos (viajan encriptados igual que un mensaje) ---
 const STICKERS=["😂","🥰","😎","🔥","💜","🌸","🦊","🐱","👑","💀","🫶","🥳","😴","🤫","💯","🚀"];
 const GIFS=[["🎉✨🎊","fiesta"],["❤️💖❤️","amor"],["🔥🔥🔥","fuego"],["🌸🌸🌸","sakura"],["⭐🌙⭐","noche"],["👏👏👏","aplauso"],["😂🤣😂","risa"],["💃🕺💃","baile"]];
 function panelStickers(){
   abrirPanel(`<b>🎨 Stickers y GIFs encriptados</b>
    <p class="nota">Toca uno y se manda cifrado. Para un GIF de archivo usa 🖼️ y elige tu .gif (se manda como imagen).</p>
    <div class="sticker-grid">${STICKERS.map(s=>`<button type="button" data-sticker="${s}">${s}</button>`).join("")}</div>
    <div class="gif-grid">${GIFS.map(([g,n])=>`<button type="button" data-gif="${g}" title="${n}">${g}<span>${n}</span></button>`).join("")}</div>`);
   panel.querySelectorAll("[data-sticker]").forEach(x=>x.onclick=()=>{if(necesitaSala())mandar("sticker",x.dataset.sticker);});
   panel.querySelectorAll("[data-gif]").forEach(x=>x.onclick=()=>{if(necesitaSala())mandar("gif",x.dataset.gif);});
 }

 // --- Encuestas ---
 const encuestas={}; // id -> {pregunta,opciones,votos:{de:indice},cuerpos:[]}
 function pintarEncuestaEn(cuerpo,e){
   cuerpo.innerHTML="";
   const box=document.createElement("div");box.className="encuesta";
   const titulo=document.createElement("b");titulo.textContent="📊 "+e.pregunta;box.appendChild(titulo);
   const total=Object.keys(e.votos).length;
   e.opciones.forEach((op,i)=>{
     const n=Object.values(e.votos).filter(v=>v===i).length;
     const btn=document.createElement("button");btn.type="button";btn.className="encuesta-op"+(e.votos[idYo]===i?" mi-voto":"");
     btn.innerHTML=`<span></span><span>${total?Math.round(n/total*100):0}% · ${n}</span>`;
     btn.querySelector("span").textContent=op;
     const barra=document.createElement("i");barra.style.width=(total?n/total*100:0)+"%";btn.appendChild(barra);
     btn.onclick=()=>{if(necesitaSala())mandar("voto",{encuesta:e.id,opcion:i});};
     box.appendChild(btn);
   });
   const pie=document.createElement("small");pie.textContent=total+" voto(s) · toca una opción para votar";box.appendChild(pie);
   cuerpo.appendChild(box);
 }
 window.__pintarEncuesta=(cuerpo,datos)=>{
   if(!datos||!datos.id)return;
   if(!encuestas[datos.id])encuestas[datos.id]={...datos,votos:{},cuerpos:[]};
   const e=encuestas[datos.id];e.cuerpos.push(cuerpo);pintarEncuestaEn(cuerpo,e);
 };
 function panelEncuesta(){
   abrirPanel(`<b>📊 Nueva encuesta</b>
    <label>Pregunta<input id="encPregunta" maxlength="120" placeholder="¿A qué hora nos vemos?"></label>
    <label>Opciones separadas con coma<input id="encOpciones" maxlength="200" placeholder="Hoy, Mañana, El sábado"></label>
    <button class="mini" id="encCrear" type="button">Mandar encuesta</button>`);
   $('#encCrear').onclick=()=>{
     if(!necesitaSala())return;
     const pregunta=$('#encPregunta').value.trim();
     const opciones=$('#encOpciones').value.split(",").map(s=>s.trim()).filter(Boolean).slice(0,6);
     if(!pregunta||opciones.length<2)return avisar("Pon pregunta y mínimo 2 opciones 📊");
     mandar("encuesta",{id:Math.random().toString(36).slice(2),pregunta,opciones});cerrarPanel();
   };
 }

 // --- Juego piedra, papel o tijera ---
 const MANOS={piedra:"✊",papel:"✋",tijera:"✌️"};
 const rondas={}; // id -> {mia, suya, de}
 function resultadoJuego(mia,suya){
   if(mia===suya)return "Empate 🤝";
   const gana={piedra:"tijera",papel:"piedra",tijera:"papel"};
   return gana[mia]===suya?"¡Ganaste! 🏆":"Perdiste 😅";
 }
 function panelJuego(rondaId){
   abrirPanel(`<b>✊ Piedra, papel o tijera</b>
    <p class="nota">${rondaId?"Te retaron: elige tu mano. Se revela cuando los dos elijan.":"Elige tu mano y se manda el reto cifrado. Se revela cuando los dos elijan."}</p>
    <div class="juego-grid">${Object.entries(MANOS).map(([k,v])=>`<button type="button" data-mano="${k}">${v}<span>${k}</span></button>`).join("")}</div>`);
   panel.querySelectorAll("[data-mano]").forEach(x=>x.onclick=()=>{
     if(!necesitaSala())return;
     const id=rondaId||Math.random().toString(36).slice(2);
     if(!rondas[id])rondas[id]={};
     rondas[id].mia=x.dataset.mano;
     mandar("juego",{ronda:id,mano:x.dataset.mano});
     avisar("✊ Elegiste "+x.dataset.mano+". Esperando a la otra persona…");cerrarPanel();
     revisarRonda(id);
   });
 }
 function revisarRonda(id){
   const r=rondas[id];if(!r||!r.mia||!r.suya||r.fin)return;r.fin=true;
   avisar(`✊ Tú ${MANOS[r.mia]} ${r.mia} vs ${MANOS[r.suya]} ${r.suya} — ${resultadoJuego(r.mia,r.suya)}`);
   mandar("texto",`✊ Piedra, papel o tijera: yo saqué ${MANOS[r.mia]} ${r.mia}, tú ${MANOS[r.suya]} ${r.suya}. ${resultadoJuego(r.mia,r.suya)==="Empate 🤝"?"Empate 🤝":resultadoJuego(r.mia,r.suya)==="¡Ganaste! 🏆"?"¡Gané! 🏆":"Ganaste tú 🏆"}`);
 }

 // --- Recibir extras cifrados ---
 window.__extrasRecibir=(datos,m)=>{
   if(datos.tipo==="voto"&&datos.contenido){
     const e=encuestas[datos.contenido.encuesta];
     if(e){e.votos[m.de]=datos.contenido.opcion;e.cuerpos.forEach(c=>pintarEncuestaEn(c,e));}
     return true;
   }
   if(datos.tipo==="juego"&&datos.contenido){
     if(m.de===idYo)return true;
     const id=datos.contenido.ronda;
     if(!rondas[id])rondas[id]={};
     rondas[id].suya=datos.contenido.mano;
     if(!rondas[id].mia){avisar("✊ Te retaron a piedra, papel o tijera.");panelJuego(id);}
     else revisarRonda(id);
     return true;
   }
   return false;
 };

 // --- Estados/Historias: salen en la página, ver UNA sola vez por persona, duran máx. 24 h ---
 // Local: se comparten entre pestañas de la misma compu (localStorage + BroadcastChannel).
 // Firebase: nodo "historias" para verse entre compus (sin contraseña de sala; no subas nada íntimo ahí).
 const canalHistorias=window.BroadcastChannel?new BroadcastChannel("chat-secreto-historias"):null;
 let historiasFirebase=null;
 const leerHistorias=()=>{try{return JSON.parse(localStorage.getItem("cs-historias")||"[]").filter(h=>h&&h.id&&Date.now()-h.ts<86400000);}catch(e){return[];}};
 const guardarHistorias=a=>{try{localStorage.setItem("cs-historias",JSON.stringify(a.slice(0,30)));}catch(e){}};
 const historiasVisibles=()=> (historiasFirebase||leerHistorias()).filter(h=>Date.now()-h.ts<86400000 && !(h.vistas&&h.vistas[idYo]) && h.de!==idYo || (h.de===idYo&&Date.now()-h.ts<86400000&&!(h.vistas&&h.vistas[idYo])));
 function avisarHistorias(){if(canalHistorias)canalHistorias.postMessage({tipo:"historias"});}
 function publicarHistoria(h){
   if(FIREBASE_CONFIG&&window.firebase){if(!db){firebase.initializeApp(FIREBASE_CONFIG);db=firebase.database();}
     db.ref("historias/"+h.id).set(h);avisar("⭕ Estado puesto: se ve una sola vez y dura máx. 24 h.");return;}
   const a=leerHistorias();a.unshift(h);guardarHistorias(a);avisarHistorias();pintarHistorias();
   avisar("⭕ Estado puesto: se ve una sola vez (en esta compu; entre compus falta Firebase).");
 }
 function marcarVista(h){
   h.vistas=h.vistas||{};h.vistas[idYo]=Date.now();
   if(FIREBASE_CONFIG&&window.firebase&&db){db.ref("historias/"+h.id+"/vistas/"+idYo).set(Date.now());}
   else{const a=leerHistorias().map(x=>x.id===h.id?h:x);guardarHistorias(a);avisarHistorias();}
 }
 function verHistoria(h){
   marcarVista(h); // se quema para ti en cuanto la abres: no se puede volver a ver
   const visor=$('#visorHistoria'),cont=$('#visorContenido');if(!visor||!cont){pintarHistorias();return;}
   cont.innerHTML="";
   if(h.foto){const img=document.createElement("img");img.src=h.foto;img.alt="Historia";cont.appendChild(img);}
   else{const p=document.createElement("div");p.className="visor-texto";p.textContent=h.texto||"⭕";cont.appendChild(p);}
   $('#visorAutor').textContent=(h.autor||"Anónimo")+" · vista una sola vez 🔥 se quema al cerrar";
   visor.hidden=false;pintarHistorias();
   clearTimeout(window.__visorTimer);window.__visorTimer=setTimeout(()=>{visor.hidden=true;cont.innerHTML="";},15000);
 }
 const cerrarVisor=()=>{const v=$('#visorHistoria');if(v)v.hidden=true;const c=$('#visorContenido');if(c)c.innerHTML="";};
 const btnCerrarH=$('#cerrarHistoria');if(btnCerrarH)btnCerrarH.onclick=cerrarVisor;
 function pintarHistorias(){
   const caja=$('#historias');if(!caja)return;
   if(!historiasFirebase)guardarHistorias(leerHistorias());
   const hs=historiasVisibles();
   caja.innerHTML=hs.length?"":'<span class="nota">Sin estados. Sube uno: sale aquí, se ve una sola vez y dura máx. 24 h.</span>';
   hs.forEach(h=>{
     const wrap=document.createElement("span");wrap.className="historia-wrap";
     const b=document.createElement("button");b.type="button";b.className="historia";b.title="Ver una sola vez 🔥";
     if(h.foto){const img=document.createElement("img");img.src=h.foto;b.appendChild(img);}
     else b.textContent=(h.texto||"⭕").slice(0,18);
     b.onclick=()=>verHistoria(h);
     const nom=document.createElement("small");nom.textContent=h.de===idYo?"Tú":(h.autor||"Anónimo");
     wrap.appendChild(b);wrap.appendChild(nom);caja.appendChild(wrap);
   });
 }
 if(canalHistorias)canalHistorias.onmessage=()=>pintarHistorias();
 addEventListener("storage",e=>{if(e.key==="cs-historias")pintarHistorias();});
 if(FIREBASE_CONFIG&&window.firebase){
   if(!db){firebase.initializeApp(FIREBASE_CONFIG);db=firebase.database();}
   db.ref("historias").on("value",s=>{const v=s.val()||{};historiasFirebase=Object.values(v);
     historiasFirebase.forEach(h=>{if(Date.now()-h.ts>=86400000)db.ref("historias/"+h.id).remove();});
     pintarHistorias();});
 }
 const btnH=$('#btnHistoria'),fotoH=$('#historiaFoto');
 if(btnH)btnH.onclick=()=>{
   const texto=prompt("Texto de tu estado (déjalo vacío para subir foto): se ve una sola vez.");
   if(texto===null)return;
   if(texto.trim())publicarHistoria({id:Math.random().toString(36).slice(2,10),de:idYo,autor:($('#apodo').value.trim()||"Anónimo"),texto:texto.trim().slice(0,120),ts:Date.now(),vistas:{}});
   else if(fotoH)fotoH.click();
 };
 if(fotoH)fotoH.onchange=()=>{
   const f=fotoH.files[0];if(!f)return;const img=new Image();
   img.onload=()=>{
     const escala=Math.min(1,600/img.width),cv=document.createElement("canvas");
     cv.width=img.width*escala;cv.height=img.height*escala;
     cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
     publicarHistoria({id:Math.random().toString(36).slice(2,10),de:idYo,autor:($('#apodo').value.trim()||"Anónimo"),foto:cv.toDataURL("image/jpeg",.6),ts:Date.now(),vistas:{}});
   };
   img.src=URL.createObjectURL(f);fotoH.value="";
 };
 pintarHistorias();setInterval(pintarHistorias,60000);

 // --- Copia de seguridad cifrada (ajustes e historias; NO conversaciones, no se guardan) ---
 async function llaveCopia(pass,salt){
   const base=await crypto.subtle.importKey("raw",enc.encode(pass),"PBKDF2",false,["deriveKey"]);
   return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:150000,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
 }
 function datosCopia(){
   const out={};
   for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);
     if(k&&k.startsWith("cs-")&&!k.startsWith("cs-pres-")&&k!=="cs-pin-hash")out[k]=localStorage.getItem(k);}
   return out;
 }
 function panelCopia(){
   abrirPanel(`<b>💾 Copia de seguridad cifrada</b>
    <p class="nota">Guarda tus ajustes, diseño, historias y programados en un archivo cifrado con tu contraseña. No guarda conversaciones: no existen guardadas.</p>
    <div class="extras-fila"><button class="mini" id="copiaExportar" type="button">Descargar copia</button>
    <label class="mini copia-importar">Restaurar copia<input id="copiaArchivo" type="file" accept=".json,application/json" hidden></label></div>`);
   $('#copiaExportar').onclick=async()=>{
     const pass=prompt("Contraseña para cifrar tu copia (mínimo 6 letras):");if(!pass)return;
     if(pass.length<6)return avisar("Contraseña muy corta 💾");
     const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
     const datos=await crypto.subtle.encrypt({name:"AES-GCM",iv},await llaveCopia(pass,salt),enc.encode(JSON.stringify(datosCopia())));
     const archivo={app:"Chat Secreto",tipo:"copia-cifrada",salt:b64(salt),iv:b64(iv),datos:b64(datos)};
     const a=document.createElement("a");
     a.href=URL.createObjectURL(new Blob([JSON.stringify(archivo)],{type:"application/json"}));
     a.download="chat-secreto-copia.json";a.click();URL.revokeObjectURL(a.href);
     avisar("💾 Copia cifrada descargada. Sin tu contraseña nadie la abre.");
   };
   $('#copiaArchivo').onchange=async e=>{
     const f=e.target.files[0];if(!f)return;
     try{
       const archivo=JSON.parse(await f.text());
       if(archivo.tipo!=="copia-cifrada")throw 0;
       const pass=prompt("Contraseña de la copia:");if(!pass)return;
       const plano=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(archivo.iv)},await llaveCopia(pass,unb64(archivo.salt)),unb64(archivo.datos));
       const datos=JSON.parse(dec.decode(plano));
       Object.entries(datos).forEach(([k,v])=>{if(k.startsWith("cs-"))localStorage.setItem(k,v);});
       avisar("💾 Copia restaurada. Recarga la página para ver tus ajustes.");
     }catch(err){avisar("💾 No se pudo abrir la copia: contraseña mal o archivo dañado.");}
   };
 }
})();

