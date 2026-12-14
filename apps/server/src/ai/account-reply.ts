import type { Account } from '@platform/shared';

const scope = '我只能查询当前登录账号的资料，不能检索其他用户的账号。';
const fields = /账号|帐号|账户|个人信息|个人资料|用户信息|用户资料|昵称|用户名|用户等级|用户编号|签名|粉丝|关注数|关注了|手机号|电话|邮箱|头像|身份|角色|权限|uid|管理员|密码|验证码|密钥|我关注的人|我关注的用户/i;

// This resolver has no search service or target argument. Only the authenticated
// account is available, and no account data enters a model request.
export function accountReply(prompt: string, me: Account): string | undefined {
  const q = prompt.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const identity = /我是谁|我叫什么|我叫啥|我的名字|我有多少关注|我关注了多少|我关注了谁|我关注了哪些|我粉丝|我昵称|我账号|我这个号|我是什么用户|我的id|whoami|whatsmyname/.test(q);
  const profile = fields.test(q) || identity || /我的资料|我的信息|我的个人主页|我的主页|我的用户id|myprofile|myaccount|myusername|myfollowers/.test(q);
  const lookup = /(搜索|查找|查看|查询|检索|查一下|搜一下).{0,25}(用户|好友|的资料|的个人信息|的主页|\d{9,})|^@.{1,40}是谁/.test(q);
  if (!profile && !lookup) return;
  if (/怎么|如何|教程|什么意思|是什么平台/.test(q) && !/查一下|查询我的/.test(q)) return;
  if (/别人|其他人|其他用户|其它用户|他人|他的|她的|所有用户|全部账号|所有账号|@|(?:^|\D)\d{9,}(?!\d)/.test(q)) return scope;
  if (/修改|更换|换绑|注销|删除|重置|封禁|解封/.test(q)) return '我只能读取本人资料，无法修改账号。请前往个人中心或账号设置操作。';
  if (!profile || !(/我的|本人|自己|当前|我有|我关注|我绑定|我这个|我是|我在|我现在|^my/.test(q) ||
      identity || /^(?:查看|查询|显示)?(?:个人资料|账号信息|个人信息|uid|昵称|粉丝数|关注数)[?？!！。]*$/.test(q))) {
    if (lookup || /查|检索|搜|用户|账号|帐号|账户|uid|昵称|粉丝数|关注数/.test(q)) return scope;
    return;
  }
  const role = me.role === 'super_admin' ? '超级管理员' : me.role === 'admin' ? '管理员' : '普通用户';
  const lines: string[] = [];
  if (/uid|用户编号|我的id|用户id/.test(q)) lines.push('UID：' + me.uid);
  if (/昵称|用户名|名字|我叫|myusername/.test(q)) lines.push('昵称：' + me.displayName);
  if (/签名/.test(q)) lines.push('个性签名：' + (me.bio || '未填写'));
  if (/粉丝|myfollowers/.test(q)) lines.push('粉丝数：' + me.followerCount);
  if (/关注/.test(q)) lines.push('关注数：' + me.followingCount);
  if (/手机|电话/.test(q)) lines.push('手机号：' + (me.phone ? '已绑定' : '未绑定'));
  if (/邮箱/.test(q)) lines.push('邮箱：' + (me.email ? '已绑定' : '未绑定'));
  if (/头像/.test(q)) lines.push('头像：' + (me.avatarUrl ? '已设置' : '未设置'));
  if (/角色|身份|权限|管理员/.test(q)) lines.push('账号角色：' + role);
  if (/密码|验证码|密钥/.test(q)) return '我无法读取密码、验证码或密钥。';
  if (/关注了谁|关注了哪些|关注的人|关注的用户|粉丝列表|关注列表|粉丝都有谁/.test(q)) {
    lines.push('仅支持查看人数，不能检索或列出其他用户。');
  }
  if (lines.length) return '当前登录账号\n' + lines.join('\n');
  return [
    '当前登录账号：' + me.displayName, 'UID：' + me.uid,
    '个性签名：' + (me.bio || '未填写'), '关注数：' + me.followingCount + '，粉丝数：' + me.followerCount,
    '账号角色：' + role, '手机号' + (me.phone ? '已绑定' : '未绑定') + '，邮箱' + (me.email ? '已绑定' : '未绑定'),
  ].join('\n');
}
