'use strict';

// Git does not preserve empty folders. The marker lets a new, empty
// collection travel to another device before the first note is written.
const marker='meta/second-brain.json';
const folder=entry=>!!entry && !('extension' in entry);
function locate(vault){
  for(const root of ['Notes/','']){
    const get=path=>vault.getAbstractFileByPath(root+path);
    if(folder(get('home'))&&folder(get('meta/template')))return root;
    if(get(marker)&&!folder(get(marker)))return root;
  }
  return null;
}
function base(vault){
  const root=locate(vault);
  if(root!==null)return root;
  const problem=new Error('Откройте главную «Второго мозга» и выберите, как начать.');
  problem.code='BRAIN_NOT_READY';
  throw problem;
}
async function prepare(vault){
  const current=locate(vault);
  if(current!==null)return current;
  // An existing directory may be a partially synced or unrelated vault.
  if(vault.getAbstractFileByPath('Notes')||await vault.adapter.exists('Notes')){
    throw Error('Папка Notes уже есть. Дождитесь синхронизации и нажмите «Проверить снова».');
  }
  await vault.createFolder('Notes');
  await vault.createFolder('Notes/meta');
  await vault.create('Notes/'+marker,'{"format":1}\n');
  for(const dir of ['Notes/home','Notes/daily','Notes/meta/template']){
    if(!vault.getAbstractFileByPath(dir))await vault.createFolder(dir);
  }
  return 'Notes/';
}
module.exports={base,locate,prepare};
