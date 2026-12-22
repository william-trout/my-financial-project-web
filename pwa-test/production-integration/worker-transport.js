/* Browser transport. An HTTPS or SharedWorker transport can implement the
 * same send/message/failure/close contract without changing the domain client. */
export class WorkerTransport extends EventTarget{
 constructor(url){super();this.worker=new Worker(url,{type:"module"});this.worker.onmessage=e=>this.dispatchEvent(new CustomEvent("message",{detail:e.data}));this.worker.onerror=e=>{e.preventDefault();this.dispatchEvent(new CustomEvent("failure",{detail:e.message||"Database worker failed."}));};this.worker.onmessageerror=()=>this.dispatchEvent(new CustomEvent("failure",{detail:"Invalid worker response."}));}
 send(message){this.worker.postMessage(message);}
 close(){this.worker.terminate();}
}
