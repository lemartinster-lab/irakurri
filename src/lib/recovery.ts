/**
 * Código que va dentro del HTML, sin depender de ningún otro archivo de la app.
 *
 * Si justo después de publicar una versión el móvil conserva una página antigua cuyos
 * archivos ya no existen, la app no llega a arrancar y se queda en «Cargando…». Al detectar
 * que falla un archivo propio, retira la copia guardada de la app (no los libros) y recarga
 * una vez. Como mucho una vez por minuto, y nunca sin conexión, para no entrar en bucle.
 */
export const RECOVERY_SCRIPT = `(function(){
  var KEY="irakurri:recovery";
  addEventListener("error",function(e){
    var t=e.target;
    if(!t||t.tagName!=="SCRIPT"||(t.src||"").indexOf("/_next/static/")<0||!navigator.onLine)return;
    try{
      if(Date.now()-Number(sessionStorage.getItem(KEY)||0)<60000)return;
      sessionStorage.setItem(KEY,String(Date.now()));
    }catch(_){return}
    var again=function(){location.reload()};
    if(!navigator.serviceWorker)return again();
    navigator.serviceWorker.getRegistrations().then(function(rs){
      return Promise.all(rs.map(function(r){return r.unregister()}));
    }).then(again,again);
  },true);
})();`;
