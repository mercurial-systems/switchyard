// The same identity, WebGL engine and reduced-motion fallback as the main window.
import {Character} from "../../components/Character";
import {characterFor} from "../../lib/characters";

export type Member = Parameters<typeof characterFor>[0] & {name:string};

export function Teammate({member,size,busy=false}:{member:Member;size:number;busy?:boolean}){
    return <Character c={characterFor(member)} size={size} mood={busy?"busy":"idle"}/>;
}
