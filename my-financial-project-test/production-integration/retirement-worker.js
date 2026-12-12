import {runMfpProjection} from "./mfp-retirement-adapter.js?v=20261211-552";
self.onmessage=e=>{const {id,prepared,reference,options}=e.data||{};try{self.postMessage({id,ok:true,result:runMfpProjection(prepared,reference,options)});}catch(error){self.postMessage({id,ok:false,error:error.message||String(error)});}};
