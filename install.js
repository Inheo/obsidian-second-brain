'use strict';
// Run with Node.js. The plugin itself only needs the Obsidian API.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const manifest=require('./manifest.json');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n');
function bundle(){
  const files=['draft','core','search','words','tasks','board-store','board','connections','research','shelves','recall','map-model','map-view','storage','github','exchange','sync','sync-ui','home','main'];
  const sources=files.map(name=>JSON.stringify('./'+name)+':function(module,require){\n'+read('src/'+name+'.js')+'\n}');
  return [
    "'use strict';",
    '// Inheo/obsidian-second-brain '+manifest.version+' · built with install.js',
    'const entries={'+sources.join(',\n')+'};',
    'const cache=new Map();',
    'function get(id){',
    '  if(id==="obsidian")return require(id);',
    '  if(!Object.hasOwn(entries,id))throw new Error(id);',
    '  if(!cache.has(id)){const mod={exports:{}};entries[id](mod,get);cache.set(id,mod.exports)}',
    '  return cache.get(id);',
    '}',
    'module.exports=get("./main");',''
  ].join('\n');
}
function install(vault,enable){
  const config=path.join(vault,'.obsidian');
  const plugins=path.join(config,'plugins');
  const dest=path.join(plugins,manifest.id);
  const known=path.join(config,'community-plugins.json');
  if(!fs.existsSync(config))throw Error('Не найдена папка .obsidian');
  for(const name of [config,plugins,dest]){
    if(fs.existsSync(name)&&(!fs.lstatSync(name).isDirectory()||path.relative(name,fs.realpathSync.native(name))))throw Error('Необычный каталог '+name);
  }
  if(fs.existsSync(dest)){
    const installed=JSON.parse(fs.readFileSync(path.join(dest,'manifest.json'),'utf8'));
    assert.equal(installed.id,manifest.id);
  }
  const enabled=enable?JSON.parse(fs.readFileSync(known,'utf8').replace(/^\uFEFF/,'')):[];
  assert.ok(Array.isArray(enabled));
  if(!fs.existsSync(plugins))fs.mkdirSync(plugins);
  if(!fs.existsSync(dest))fs.mkdirSync(dest);
  function put(file,content){
    const target=fs.lstatSync(file,{throwIfNoEntry:false});
    if(target&&(!target.isFile()||target.nlink!==1))throw Error('Необычный файл '+file);
    if(target&&fs.readFileSync(file,'utf8')===content)return;
    const tmp=file+'.'+process.pid+'.tmp';
    fs.writeFileSync(tmp,content,{flag:'wx'});
    fs.renameSync(tmp,file);
  }
  put(path.join(dest,'main.js'),bundle());
  put(path.join(dest,'styles.css'),styles());
  put(path.join(dest,'manifest.json'),read('manifest.json'));
  if(enable&&!enabled.includes(manifest.id)){
    const backup=path.join(dest,'community-plugins.before.json');
    if(!fs.existsSync(backup))fs.copyFileSync(known,backup,fs.constants.COPYFILE_EXCL);
    put(known,JSON.stringify([...enabled,manifest.id],null,2)+'\n');
  }
  return dest;
}
function build(out=path.join(__dirname,'dist'),tag=manifest.version){
  assert.match(manifest.version,/^\d+\.\d+\.\d+$/);
  assert.equal(tag,manifest.version,'Release tag must match manifest.json');
  assert.equal(require('./versions.json')[tag],manifest.minAppVersion,'Update versions.json');
  if(!fs.existsSync(out))fs.mkdirSync(out);
  assert.ok(fs.lstatSync(out).isDirectory());
  const files={'main.js':bundle(),'styles.css':styles(),'manifest.json':read('manifest.json')};
  for(const [name,data] of Object.entries(files)){
    const file=path.join(out,name);
    const before=fs.lstatSync(file,{throwIfNoEntry:false});
    if(before&&(!before.isFile()||before.nlink!==1))throw Error('Unexpected file '+name);
    fs.writeFileSync(file,data);
  }
  return out;
}
if(require.main===module){
  const [action,arg,flag]=process.argv.slice(2);
  if(action==='build'&&!flag)console.log(build(undefined,arg));
  else if(action==='--vault'&&arg&&(!flag||flag==='--enable'))console.log(install(path.resolve(arg),flag==='--enable'));
  else throw Error('node install.js build [version] | node install.js --vault <path> [--enable]');
}
function styles(){return ['styles.css','home.css','recall.css','shelves.css','sync.css','map.css'].map(read).join('\n')}
module.exports={bundle,install,styles,build};
