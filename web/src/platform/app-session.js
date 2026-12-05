let identity=null,generation=0,active=false;
export function bindAppSession(value){identity=value;active=!!identity?.binding?.address;generation++;window.dispatchEvent(new Event(active?'app-access-opened':'app-access-locked'));}
export function isAuthenticated(){return active;}
export function isWalletReady(){return active;}
export function getSessionGeneration(){return generation;}







// This adapter cannot authenticate itself or create a PIN session.



