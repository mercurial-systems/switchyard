import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync,symlinkSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import projects from "../electron/code-projects.cjs";

test("project instructions create, edit, reject concurrent edits and refuse links",t=>{
  const path=mkdtempSync(join(tmpdir(),"instructions-"));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  const edit=update=>projects.instructions({path},update);
  const file=join(path,"AGENTS.md");
  const blank=edit();
  assert.equal(blank.revision,null);
  edit({...blank,text:"A"});
  assert.throws(()=>edit({...blank,text:"B"}),/changed/);
  edit({...edit(),text:"Unicode ✓"});
  const saved=edit();
  assert.equal(saved.text,"Unicode ✓");
  writeFileSync(file,"external");
  assert.throws(()=>edit({...saved,text:"overwrite"}),/changed/);
  rmSync(file);
  const other=join(path,"other");
  writeFileSync(other,"preserve");
  symlinkSync(other,file);
  assert.throws(()=>edit({...blank,text:"overwrite"}));
  assert.equal(readFileSync(other,"utf8"),"preserve");
});
