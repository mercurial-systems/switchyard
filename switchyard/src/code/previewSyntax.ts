import {createHighlighterCore} from "shiki/core";
import {createJavaScriptRegexEngine} from "shiki/engine/javascript";

// Load the engine on first hover, and only the grammar in view.
const loaders={
  tsx:()=>import("shiki/langs/tsx.mjs"), javascript:()=>import("shiki/langs/javascript.mjs"),
  python:()=>import("shiki/langs/python.mjs"), rust:()=>import("shiki/langs/rust.mjs"),
  css:()=>import("shiki/langs/css.mjs"),html:()=>import("shiki/langs/html.mjs"),
  json:()=>import("shiki/langs/json.mjs"),bash:()=>import("shiki/langs/bash.mjs"),
  go:()=>import("shiki/langs/go.mjs"),swift:()=>import("shiki/langs/swift.mjs"),
  java:()=>import("shiki/langs/java.mjs"),sql:()=>import("shiki/langs/sql.mjs"),
  cpp:()=>import("shiki/langs/cpp.mjs"),ruby:()=>import("shiki/langs/ruby.mjs"),
};
const aliases:Record<string,keyof typeof loaders>={ts:"tsx",tsx:"tsx",jsx:"tsx",js:"javascript",mjs:"javascript",cjs:"javascript",
  py:"python",rs:"rust",css:"css",html:"html",json:"json",sh:"bash",go:"go",swift:"swift",java:"java",sql:"sql",c:"cpp",cpp:"cpp",h:"cpp",rb:"ruby"};
const theme="github-dark";
const engine=createHighlighterCore({engine:createJavaScriptRegexEngine(),themes:[import("shiki/themes/github-dark.mjs")],langs:[]});
export async function colorize(file:string,text:string) {
  const ext=file.split(".").pop()?.toLowerCase()??"";
  if(!Object.hasOwn(aliases,ext)) return;
  const lang=aliases[ext], highlighter=await engine;
  if(!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(await loaders[lang]());
  return highlighter.codeToTokens(text,{lang,theme}).tokens;
}
