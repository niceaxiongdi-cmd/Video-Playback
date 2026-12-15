const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises');
const { Readable } = require('node:stream');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { videoEvidence, atTime, captionWindow } = require('../dist/ai/video-evidence.js');
const { ActivityService } = require('../dist/ai/activity.service.js');
const { YohoController } = require('../dist/ai/yoho.controller.js');
const { AiService } = require('../dist/ai/ai.service.js');

test('timestamps select late captions and preserve time order', () => {
  assert.equal(atTime('第2分15秒'), 135000);
  assert.equal(atTime('看01:02:03的画面'), 3723000);
  const cues = Array.from({length: 500}, (_,i)=>({startMs:i*1000,endMs:i*1000+900,text:'片段'+i}));
  const result = captionWindow(cues, 490000);
  assert.match(result.captions, /片段490/);
  assert.doesNotMatch(result.captions, /片段480|片段499/);
  assert.ok(result.captions.indexOf('片段489') < result.captions.indexOf('片段490'));
  assert.match(captionWindow(cues, undefined, 9).captions, /片段499/);
  assert.match(captionWindow(cues, undefined, 1, true).captions, /片段499/);
});

test('timestamp windows omit distant cues even on short or sparse transcripts', () => {
  const cues = [{ startMs: 10000, endMs: 11000, text: '第一段' },
    { startMs: 20000, endMs: 21000, text: '第二段' }];
  assert.match(captionWindow(cues, 10000).captions, /第一段/);
  assert.doesNotMatch(captionWindow(cues, 10000).captions, /第二段/);
  assert.doesNotMatch(captionWindow(cues, 20000).captions, /第一段/);
  assert.equal(captionWindow(cues, 50000).captions, '');
});

test('FFmpeg reads video frames and timed embedded subtitles from the same published source', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'yoho-clip-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'sub.srt'), '1\n00:00:00,100 --> 00:00:01,900\n字幕测试\n\n');
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-loglevel','error','-f','lavfi','-i','color=red:size=128x96:duration=2',
    '-i',join(dir,'sub.srt'),'-c:v','mpeg4','-c:s','srt',join(dir,'clip.mkv')], {windowsHide:true});
  const clip = await readFile(join(dir,'clip.mkv'));
  const id = 'a1234567-1234-1234-1234-123456789abc';
  const infra = { database:{ video: {findFirst: async ({where})=>{
    assert.deepEqual(where,{id,status:'PUBLISHED',deletedAt:null});
    return {title:'测试',description:'',durationMs:null,files:[{bucket:'test',objectKey:'source'}]};
  }}}, storage:{getObject:async()=>Readable.from([clip])} };
  const mock = {describeFrames:async frames=>{
    assert.equal(frames.length,1);
    assert.equal(frames[0].time,'00:00:01');
    assert.equal(frames[0].image.readUInt16BE(),0xffd8);
    return '红色画面';
  }};
  const result=await videoEvidence(infra,{status:async()=>({status:'idle'})},process.env.TEST_LOCAL_VISION ? new AiService() : mock,id,'第1秒的画面和字幕是什么？');
  assert.match(result.direct,/红/);
  assert.match(result.direct,/00:00:00–00:00:01.*字幕测试/);
  assert.equal(result.video.durationMs,2000);
});

test('private library uses session ownership and returns only sanitized local results', {skip:!process.env.DATABASE_URL}, async()=>{
  const db = require('@platform/database').createDatabaseClient(process.env.DATABASE_URL);
  const rollback = new Error('rollback');
  try {
    await db.$transaction(async tx=>{
      const user = await tx.user.findFirstOrThrow({select:{id:true,displayName:true}});
      const video = await tx.video.findFirstOrThrow({where:{status:'PUBLISHED',deletedAt:null},select:{id:true,title:true}});
      const me={...user,uid:'000000123',role:'user',bio:'测试主页',followingCount:4,followerCount:7};
      const svc = new ActivityService({database:tx,redis:{hgetall:async()=>({}),hlen:async()=>0}});
      await svc.record(me.id,video.id,135000);
      await svc.record(me.id,video.id,1000,Date.now()-100000);
      assert.equal((await svc.recent(me.id,1))[0].positionMs,135000);
      await tx.comment.create({data:{threadKey:video.id,videoId:video.id,authorId:me.id,body:'测试自己的评论 13800000000 private@example.org'}});
      await tx.favoriteFolder.create({data:{userId:me.id,name:'测试收藏文件夹',items:{create:{videoKey:video.id}}}});
      const controller = new YohoController({requireAccount:async()=>me},{},svc,{});
      const ask = prompt=>controller.reply({headers:{'x-frame-request':'1'}},{prompt,userId:'other',history:[]});
      const {text,mode}=await ask('我的主页');
      assert.equal(mode,'account');
      for(const phrase of ['测试主页','00:02:15','测试自己的评论','测试收藏文件夹','投稿','点赞']) assert.ok(text.includes(phrase),phrase);
      assert.doesNotMatch(text,/13800000000|private@example|手机号|邮箱/);
      assert.match((await ask('我的观看历史')).text,/00:02:15/);
      assert.match((await ask('查看别人的收藏')).text,/不能检索/);
      assert.match((await ask('我的评论')).text,/测试自己的评论/);
      const other = await svc.answer('我的主页',{...me,id:require('node:crypto').randomUUID()});
      assert.doesNotMatch(other,/测试自己的评论|测试收藏文件夹|00:02:15/);
      await svc.record(me.id,video.id,null);
      assert.doesNotMatch((await ask('我的观看历史')).text,/00:02:15/);
      throw rollback;
    },{timeout:15000}).then(()=>assert.fail(),e=>{if(e!==rollback)throw e});
  } finally {await db.$disconnect()}
});
