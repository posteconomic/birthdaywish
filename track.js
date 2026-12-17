/* birthdaywish.ai: Meta pixel + ad attribution. Shared by the site and the preview page.
   The pixel loads only when the visitor is not in Europe (until a consent banner exists) and has not
   sent Do Not Track / Global Privacy Control. BW.ok says which. Nothing here is a secret. */
(function(){
var PID="2396417097774494",DAY=864e5;
function get(k){try{return localStorage.getItem(k)}catch(e){return null}}
function put(k,v){try{localStorage.setItem(k,v)}catch(e){}}
function cookie(n){var m=document.cookie.match(new RegExp("(?:^|; )"+n+"=([^;]*)"));return m?decodeURIComponent(m[1]):""}
var tz="";try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch(e){}
var ok=!/^(Europe|Atlantic\/(Reykjavik|Faroe|Canary|Madeira|Azores)|Africa\/Ceuta)/.test(tz)&&navigator.doNotTrack!=="1"&&navigator.globalPrivacyControl!==true;
put("bw_track",ok?"1":"0");
var KEYS=["utm_source","utm_medium","utm_campaign","utm_content","utm_term","ad_id","adset_id","campaign_id"];
var attr={};
try{var sp=new URLSearchParams(location.search),seen=false,fbclid=sp.get("fbclid");
 KEYS.forEach(function(k){var v=sp.get(k);if(v){attr[k]=v.slice(0,200);seen=true}});
 if(fbclid){attr.fbclid=fbclid.slice(0,200);seen=true}
 if(seen){attr.t=Date.now();put("bw_attr",JSON.stringify(attr))}
 else{var old=JSON.parse(get("bw_attr")||"null");if(old&&Date.now()-old.t<30*DAY)attr=old}
}catch(e){}
window.BW={ok:ok,
 track:function(){if(ok&&window.fbq)window.fbq.apply(null,arguments)},
 attr:function(){
  var o={};KEYS.forEach(function(k){if(attr[k])o[k]=attr[k]});
  if(ok){var fbc=cookie("_fbc");if(!fbc&&attr.fbclid)fbc="fb.1."+(attr.t||Date.now())+"."+attr.fbclid;
   if(fbc)o.fbc=fbc.slice(0,200);var fbp=cookie("_fbp");if(fbp)o.fbp=fbp.slice(0,200);o.client_ua=navigator.userAgent.slice(0,400)}
  o.tracking_ok=ok;return o}};
if(!ok)return;
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");
fbq("init",PID);fbq("track","PageView");
})();
