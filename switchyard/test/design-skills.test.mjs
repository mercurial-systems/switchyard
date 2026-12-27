import test from 'node:test';
import assert from 'node:assert/strict';
import { designProfile, designSkills } from '../core/agent/design-skills.mjs';
import { webRequest, noPreview } from '../core/agent/code-workflow.mjs';

test('The requested surface selects the design guidance, including exclusions and follow-ups',()=>{
  for(const [prompt,expected] of [
    ['Build a CRM web app. No marketing page or landing page.','product'],
    ['Create a landing page for a productivity app','story'],
    ['Redesign the booking checkout and cart','commerce'],
    ['Improve the date picker in this dashboard','component'],
    ['Make a component for the navigation','component'],
    ['Make a travel portfolio without a checkout','story'],
    ["Don't build a landing page. Create a web app.",'product'],
    ['Build a dashboard instead of a marketing site','product'],
    ['Create a web app with tables','product'],
  ]) assert.equal(designProfile(prompt),expected,prompt);
  const history=[{role:'user',content:'Build a CRM dashboard.'},{role:'assistant',content:'landing page'}];
  assert.equal(designProfile('Improve the spacing',history),'product');
  assert.equal(designProfile('Now design the storefront',history),'commerce');
});

test('Discovery tools put real choices in view without restyling campaigns or component edits',()=>{
  const instructions=(prompt,signals=['schedule','artwork'],deep=true)=>designSkills(prompt,{deep,signals}).join(' ');
  assert.match(instructions('Build the app in the brief'),/opening view around a real choice/);
  assert.match(instructions('Design a library web app',[]),/same item, position and keyboard focus/);
  for(const text of [instructions('Build a landing page for an app'),instructions('Fix the dialog'),
    instructions('Build a dashboard',[],true),instructions('Build an app',undefined,false)])
    assert.doesNotMatch(text,/opening view around a real choice/);
});

test('Skills adapt to the request and local resources without echoing untrusted input',()=>{
  const rules=designSkills('Design a dashboard with a data grid, charts and animation. SECRET-MARKER',
    {deep:true,project:{system:true,fonts:true,art:true}}).join('\n');
  for(const cue of ['Collections.', 'Data graphics.', 'Motion.', 'local visual assets','supplied font','local design tokens','three structurally distinct']) assert.ok(rules.includes(cue),cue);
  assert.doesNotMatch(rules,/SECRET-MARKER|Data entry\.|Reading\./);
  const normal=designSkills('Redesign a booking form').join('\n');
  assert.match(normal,/Data entry\./);
  assert.doesNotMatch(normal,/Data graphics\.|supplied font|three structurally distinct/);
  assert.match(designSkills('Design an editorial website').join('\n'),/Reading\./);
});

test('Web-specific edits invoke guidance while unrelated changes leave it off',()=>{
  for(const task of ['Improve the sidebar','Add a modal','Implement a combobox','Build a scheduling app','Check color contrast'])
    assert.equal(webRequest(task,[],{web:true}),true,task);
  for(const task of ['Build a web app','Design a UI','Build an online storefront','Fix this dashboard'])
    assert.equal(webRequest(task,[],{web:false}),true,task);
  for(const task of ['Implement the event counter','Update database migrations','Fix the API parser'])
    assert.equal(webRequest(task,[],{web:true}),false,task);
  assert.equal(webRequest('Add a component',[],{web:false}),false);
});

test('Preview revocation covers colloquial stop, local-only and no-upload requests',()=>{
  for(const line of ['Stop sharing previews','Stop taking screenshots','Keep the screenshots local',
    'Do not attach images','No more automatic reviews','keep all captures on my computer',
    'Never render','No previews','Don’t share screenshots','leave the previews private'])
    assert.ok(noPreview.test(line),line);
  assert.ok(!noPreview.test('Review the mobile and desktop layouts'));
});
