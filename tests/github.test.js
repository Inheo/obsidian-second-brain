'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {GitHub,DEFAULT_CLIENT,SECRET,target}=require('../src/github');
const repo={id:1234,repo:'example/notes',branch:'main'};
function mock(handler){
  const values=new Map(),calls=[];
  const storage={getSecret:k=>values.get(k),setSecret:(k,v)=>values.set(k,v)};
  const client=new GitHub({secretStorage:storage},async opts=>{
    calls.push(opts);
    const data=await handler(opts);
    return data.status?data:{status:200,json:data};
  });
  return {client,calls,values};
}
const token={access_token:'example-user-session',refresh_token:'example-renewal',expires_in:3600};
const challenge={verification_uri:'https://github.com/login/device',interval:5,expires_in:900,
  device_code:'sample-session',user_code:'TEST-CODE'};
test('Device login uses the verified endpoint, handles pending and slow_down, never sends client secrets',async()=>{
  const queue=[challenge,{error:'authorization_pending'},{error:'slow_down'},token];
  const {client,calls,values}=mock(()=>queue.shift());
  const flow=await client.begin(DEFAULT_CLIENT);
  assert.equal(flow.code,'TEST-CODE');
  assert.equal(await client.poll(flow),false);
  assert.equal(await client.poll(flow),false);
  assert.equal(flow.delay,10000);
  assert.equal(client.session(),null);
  assert.equal(await client.poll(flow),true);
  assert.ok(values.has(SECRET));
  assert.equal(await client.token(),token.access_token);
  for(const call of calls){
    assert.ok(call.url.startsWith('https://github.com/login/'));
    assert.equal(call.method,'POST');
    assert.equal(call.headers.Authorization,undefined);
    assert.ok(!call.body.includes('client_secret'));
  }
  client.clear();
  assert.equal(client.session(),null);
  await assert.rejects(client.token(),/войти/);
});
test('Login rejects unexpected hosts, secrets instead of client IDs, cancellation and expired codes',async()=>{
  const {client,calls}=mock(()=>({...challenge,verification_uri:'https://example.test/'}));
  await assert.rejects(client.begin('invalid'),/Client ID/);
  assert.equal(calls.length,0);
  await assert.rejects(client.begin(DEFAULT_CLIENT));
  await assert.rejects(client.poll({epoch:client.epoch,expires:0}));
  const q=mock(()=>challenge);
  const f=await q.client.begin(DEFAULT_CLIENT);
  q.client.clear();
  await assert.rejects(q.client.poll(f));
  assert.equal(q.client.session(),null);
});
test('Expired access tokens are rotated once even with concurrent requests',async()=>{
  const {client,calls}=mock(opts=>{
    assert.equal(opts.url,'https://github.com/login/oauth/access_token');
    assert.ok(opts.body.includes('grant_type=refresh_token'));
    return {...token,access_token:'new',refresh_token:'rotated'};
  });
  client.save(DEFAULT_CLIENT,{...token,expires_in:1},0);
  assert.deepEqual(await Promise.all([client.token(),client.token()]),['new','new']);
  assert.equal(calls.length,1);
  assert.equal(client.session().refresh,'rotated');
});
test('Only installations with contents write and eligible private repositories are offered',async()=>{
  const {client,calls}=mock(opts=>{
    if(opts.url.includes('/user/installations?'))return {installations:[
      {id:1,permissions:{contents:'read'}},{id:2,permissions:{contents:'write'}},
      {id:3,suspended_at:'yesterday',permissions:{contents:'write'}}]};
    assert.ok(opts.url.includes('/installations/2/repositories?'));
    return {repositories:[
      {id:1234,private:true,full_name:'example/notes',default_branch:'main'},
      {private:false},{private:true,archived:true},{private:true,permissions:{push:false}}]};
  });
  client.save(DEFAULT_CLIENT,token,0);
  assert.deepEqual(await client.repositories(),[repo]);
  assert.ok(calls.every(c=>c.headers.Authorization==='Bearer '+token.access_token));
});
test('Reject redirects to a different repository, public repos and incomplete trees',async()=>{
  for(const row of [{id:1,private:true},{id:1234,private:false},{id:1234,private:true,archived:true}]){
    const {client,calls}=mock(()=>({...row,full_name:repo.repo}));
    client.save(DEFAULT_CLIENT,token,0);
    await assert.rejects(client.snapshot(repo),/публичным/);
    assert.equal(calls.length,1);
  }
  assert.throws(()=>target({...repo,repo:'a/..'}));
  assert.throws(()=>target({...repo,branch:'../settings'}));
  const sha='1'.repeat(40);
  const {client}=mock(o=>o.url.includes('/branches/')?{commit:{sha,commit:{tree:{sha}}}}:
    o.url.includes('/trees/')?{tree:[],truncated:true,sha}:{private:true,id:1234,full_name:repo.repo});
  client.save(DEFAULT_CLIENT,token,0);
  await assert.rejects(client.snapshot(repo),/неполное/);
});
test('A batch uses base_tree, one parent and a non-forced branch advance',async()=>{
  const head='1'.repeat(40),tree='2'.repeat(40),nextTree='3'.repeat(40),newHead='4'.repeat(40);
  const {client,calls}=mock(o=>{
    if(o.method==='GET')return {id:1234,private:true,full_name:repo.repo};
    if(o.url.endsWith('/trees'))return {sha:nextTree};
    if(o.url.endsWith('/commits'))return {sha:newHead};
    return {object:{sha:newHead}};
  });
  client.save(DEFAULT_CLIENT,token,0);
  const changes=[{path:'home/a.md',mode:'100644',type:'blob',content:'Тест'}];
  assert.equal(await client.commit(repo,{head,tree},changes),newHead);
  assert.equal(JSON.parse(calls[1].body).base_tree,tree);
  assert.deepEqual(JSON.parse(calls[2].body).parents,[head]);
  assert.equal(calls[3].method,'PATCH');
  assert.deepEqual(JSON.parse(calls[3].body),{sha:newHead,force:false});
});
test('Credential-bearing request failures are never passed to notices',async()=>{
  const {client}=mock(o=>{throw Error(JSON.stringify(o))});
  client.save(DEFAULT_CLIENT,token,0);
  await assert.rejects(client.verify(repo),err=>!err.message.includes(token.access_token));
});
