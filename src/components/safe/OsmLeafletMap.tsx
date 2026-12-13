import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import type { LatLngPoint } from '../../types';

export interface OsmMapPin {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  color: string;
}

export interface OsmMapData {
  center: LatLngPoint;
  accuracyM: number | null;
  plannedRoute: LatLngPoint[];
  deviatedRoute: LatLngPoint[];
  simulatedPoint: LatLngPoint | null;
  rally: (LatLngPoint & { label: string }) | null;
  pins: OsmMapPin[];
  dark: boolean;
}

interface Props {
  data: OsmMapData;
  recenterKey: number;
}

/** Leaflet + OpenStreetMap tiles in a WebView: needs no API key, so the APK never shows a grey Google map. */
const HTML = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"/>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<style>html,body,#map{height:100%;margin:0;background:#e5e7eb}.leaflet-control-attribution{font-size:9px}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
var map=L.map('map',{zoomControl:false}).setView([0,0],15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var layer=L.layerGroup().addTo(map);var first=true;
function ll(p){return [p.latitude,p.longitude];}
window.render=function(d){
  layer.clearLayers();
  if(d.accuracyM){L.circle(ll(d.center),{radius:Math.min(d.accuracyM,150),color:'#2563EB',weight:1,fillOpacity:0.12}).addTo(layer);}
  L.circleMarker(ll(d.center),{radius:7,color:'#fff',weight:2,fillColor:'#2563EB',fillOpacity:1}).addTo(layer);
  if(d.plannedRoute.length>1){L.polyline(d.plannedRoute.map(ll),{color:'#2563EB',weight:5}).addTo(layer);}
  if(d.deviatedRoute.length>1){L.polyline(d.deviatedRoute.map(ll),{color:'#DC2626',weight:4,dashArray:'8 8'}).addTo(layer);}
  if(d.simulatedPoint){L.circleMarker(ll(d.simulatedPoint),{radius:9,color:'#fff',weight:2,fillColor:'#D97706',fillOpacity:1}).bindTooltip('Simulated drift point').addTo(layer);}
  if(d.rally){L.circleMarker(ll(d.rally),{radius:8,color:'#fff',weight:2,fillColor:'#059669',fillOpacity:1}).bindTooltip('Rally: '+d.rally.label).addTo(layer);}
  d.pins.forEach(function(p){L.circleMarker([p.latitude,p.longitude],{radius:7,color:'#fff',weight:2,fillColor:p.color,fillOpacity:1}).bindTooltip(p.label).addTo(layer);});
  if(first){map.setView(ll(d.center),15);first=false;}
};
window.recenter=function(c){map.setView(ll(c),16);};
document.addEventListener('message',function(e){handle(e.data);});
window.addEventListener('message',function(e){handle(e.data);});
function handle(raw){try{var m=JSON.parse(raw);if(m.type==='render')window.render(m.data);if(m.type==='recenter')window.recenter(m.center);}catch(err){}}
</script></body></html>`;

export const OsmLeafletMap: React.FC<Props> = ({ data, recenterKey }) => {
  const ref = useRef<WebView>(null);
  const ready = useRef(false);
  const json = useMemo(() => JSON.stringify(data), [data]);

  const push = () => {
    if (!ready.current) return;
    ref.current?.injectJavaScript(`window.render(${json});true;`);
  };

  useEffect(push, [json]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready.current || recenterKey === 0) return;
    ref.current?.injectJavaScript(`window.recenter(${JSON.stringify(data.center)});true;`);
  }, [recenterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <WebView
      ref={ref}
      originWhitelist={['*']}
      source={{ html: HTML, baseUrl: 'https://localhost/' }}
      style={StyleSheet.absoluteFill}
      javaScriptEnabled
      domStorageEnabled
      scrollEnabled={false}
      onLoadEnd={() => {
        ready.current = true;
        push();
      }}
    />
  );
};
