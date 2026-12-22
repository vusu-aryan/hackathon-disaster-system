/** Wayfinder public data adapters. No dependencies, browser ES module. */
const CONTRACT = {id:null,disasterType:null,evidenceType:null,severity:'unknown',source:null,sourceUrl:null,observedAt:null,validFrom:null,validUntil:null,description:null};
const fc = features => ({type:'FeatureCollection',features});
const iso = v => v == null ? null : new Date(v).toISOString();
async function getJSON(url) { const r=await fetch(url,{headers:{Accept:'application/json'}}); if(!r.ok)throw new Error(`${r.status} ${url}`); return r.json(); }
/** USGS earthquake: bbox is broad Japan region, not precise national polygon. */
export async function earthquakes({days=7,minMagnitude=2.5}={}) {
 const end=new Date(), start=new Date(end.getTime()-days*864e5);
 const q=new URLSearchParams({format:'geojson',starttime:start.toISOString(),endtime:end.toISOString(),minlatitude:'24',maxlatitude:'46',minlongitude:'122',maxlongitude:'154',minmagnitude:String(minMagnitude),orderby:'time',limit:'5000'});
 const url=`https://earthquake.usgs.gov/fdsnws/event/1/query?${q}`;
 const data=await getJSON(url);
 return fc(data.features.filter(f=>f.geometry?.type==='Point').map(f=>({type:'Feature',geometry:{type:'Point',coordinates:f.geometry.coordinates.slice(0,2)},properties:{...CONTRACT,id:f.id,disasterType:'earthquake',evidenceType:'observed',source:'USGS',sourceUrl:f.properties.url||url,observedAt:iso(f.properties.time),description:f.properties.place||null,magnitude:f.properties.mag??null,depthKm:f.geometry.coordinates[2]??null,usgsMmi:f.properties.mmi??null,usgsCdi:f.properties.cdi??null,status:f.properties.status??null}})));
}
/** Forecast data belongs at a coordinate, not across an assumed area. */
export async function weather(latitude=36.083,longitude=140.111,days=3) {
 const q=new URLSearchParams({latitude:String(latitude),longitude:String(longitude),hourly:'precipitation,wind_speed_10m,wind_gusts_10m',timezone:'Asia/Tokyo',forecast_days:String(days)});
 const url=`https://api.open-meteo.com/v1/forecast?${q}`;
 const d=await getJSON(url);return {source:'Open-Meteo',sourceUrl:url,evidenceType:'forecast',latitude:d.latitude,longitude:d.longitude,elevation:d.elevation??null,timezone:d.timezone,units:d.hourly_units,hourly:d.hourly,modelRun:null,warning:null};
}
/** Tiles: z=10 official publication; bbox lon,lat limits. Missing tiles skipped, other failures surfaced. */
export async function evacuationSites(bbox=[140.084,36.074,140.1385,36.0913],types=['flood','earthquake','tsunami','stormSurge','inlandFlood']) {
 const layers={flood:'skhb01',earthquake:'skhb04',tsunami:'skhb05',stormSurge:'skhb03',inlandFlood:'skhb07'};
 const tile=(lon,lat,z)=>[Math.floor((lon+180)/360*2**z),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z)];
 const [x0,y1]=tile(bbox[0],bbox[1],10),[x1,y0]=tile(bbox[2],bbox[3],10);
 const found=new Map();const errors=[];
 for(const type of types){const layer=layers[type];if(!layer)continue;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
   const url=`https://cyberjapandata.gsi.go.jp/xyz/${layer}/10/${x}/${y}.geojson`;
   let raw;try{raw=await getJSON(url)}catch(e){errors.push({url,error:String(e)});continue;}
   for(const f of raw.features||[]){const p=f.geometry?.coordinates;if(f.geometry?.type!=='Point'||!p||p[0]<bbox[0]||p[0]>bbox[2]||p[1]<bbox[1]||p[1]>bbox[3])continue;
    const props=f.properties||{};const key=String(props.ID??props.id??`${p[0]},${p[1]},${props.name??props.名称??''}`);
    const old=found.get(key)||{type:'Feature',geometry:{type:'Point',coordinates:p.slice(0,2)},properties:{...CONTRACT,id:key,disasterType:null,evidenceType:'static',source:'GSI designated emergency evacuation locations',sourceUrl:url,description:'Designation does not establish current accessibility or operation.',name:props.name??props.名称??null,suitability:[],originalProperties:props}};
    if(!old.properties.suitability.includes(type))old.properties.suitability.push(type);found.set(key,old);
   }
  }
 }
 return {geojson:fc([...found.values()]),errors};
}
export const JMA = Object.freeze({earthquakeList:'https://www.jma.go.jp/bosai/quake/data/list.json',tsunamiList:'https://www.jma.go.jp/bosai/tsunami/data/list.json',tsunamiZones:'https://www.jma.go.jp/bosai/common/const/geojson/tsunami.json'});
export async function jmaEarthquakeRaw(){return getJSON(JMA.earthquakeList)}
export async function jmaTsunamiRaw(){return getJSON(JMA.tsunamiList)}
/** JMA published typhoon products. Raw, since exact nested schema not verified. */
export async function jmaTyphoonTargetsRaw(){return getJSON('https://www.jma.go.jp/bosai/typhoon/data/targetTc.json')}
export async function jmaTyphoonForecastRaw(tcCode){if(!/^[A-Za-z0-9_-]+$/.test(tcCode))throw new Error('Invalid storm code');return getJSON(`https://www.jma.go.jp/bosai/typhoon/data/${tcCode}/forecast.json`)}
