import { Controller, Get, Header, NotFoundException, Query } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
@Controller('ai/knowledge')
export class KnowledgeController {
  @Get()
  @Header('Cache-Control', 'no-store')
  read(@Query('title') title: string) {
    if (typeof title !== 'string' || title.length > 160) throw new NotFoundException();
    const markdown = readFileSync(resolve(__dirname, '../../yoho-knowledge.md'), 'utf8').replace(/\r\n/g, '\n');
    let section = '', heading = '', lines: string[] = [];
    const entries: { section: string; title: string; text: string }[] = [];
    const flush = () => { if (heading) entries.push({ section, title: heading, text: lines.join('\n').trim() }); };
    for (const line of markdown.split('\n')) {
      if (line.startsWith('## ')) { flush(); section = line.slice(3).trim(); heading = ''; lines = []; }
      else if (line.startsWith('### ')) { flush(); heading = line.slice(4).trim(); lines = []; }
      else if (heading) lines.push(line);
    }
    flush();
    const entry = entries.find(e => e.title === title);
    if (!entry) throw new NotFoundException('该知识条目已更新或不存在。');
    return { ...entry, text: entry.text.slice(0, 16000), revision: createHash('sha256').update(markdown).digest('hex') };
  }
}
