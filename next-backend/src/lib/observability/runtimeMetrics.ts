import os from 'node:os';
import { statfs } from 'node:fs/promises';

/**
 * 单机运行指标采集（只读）。
 *
 * 不执行 shell、不读取环境变量密钥、不返回进程命令行。CPU 使用率通过两次
 * os.cpus() 时间片差值计算，避免依赖平台特定命令。
 */
export interface RuntimeMetrics {
  collectedAt: string;
  host: {
    hostname: string;
    platform: string;
    arch: string;
    release: string;
    uptimeSec: number;
    loadAvg: [number, number, number];
  };
  cpu: {
    model: string;
    cores: number;
    usagePercent: number;
  };
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
  };
  disk: {
    path: string;
    totalBytes: number;
    freeBytes: number;
    availableBytes: number;
    usedBytes: number;
    usedPercent: number;
  } | null;
  process: {
    pid: number;
    node: string;
    uptimeSec: number;
    rssBytes: number;
    heapTotalBytes: number;
    heapUsedBytes: number;
    externalBytes: number;
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cpuTimesSnapshot() {
  return os.cpus().map((cpu) => {
    const t = cpu.times;
    const idle = t.idle;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    return { idle, total };
  });
}

function averageCpuUsage(start: ReturnType<typeof cpuTimesSnapshot>, end: ReturnType<typeof cpuTimesSnapshot>) {
  let idleDiff = 0;
  let totalDiff = 0;
  const count = Math.min(start.length, end.length);
  for (let i = 0; i < count; i += 1) {
    idleDiff += end[i].idle - start[i].idle;
    totalDiff += end[i].total - start[i].total;
  }
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 1000) / 10));
}

async function readDiskUsage(): Promise<RuntimeMetrics['disk']> {
  try {
    const target = process.cwd();
    const stat = await statfs(target);
    const blockSize = Number(stat.bsize);
    const totalBytes = Number(stat.blocks) * blockSize;
    const freeBytes = Number(stat.bfree) * blockSize;
    const availableBytes = Number(stat.bavail) * blockSize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    return {
      path: target,
      totalBytes,
      freeBytes,
      availableBytes,
      usedBytes,
      usedPercent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
    };
  } catch {
    return null;
  }
}

export async function collectRuntimeMetrics(): Promise<RuntimeMetrics> {
  const cpuStart = cpuTimesSnapshot();
  await sleep(120);
  const cpuEnd = cpuTimesSnapshot();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const mem = process.memoryUsage();
  const disk = await readDiskUsage();
  const firstCpu = os.cpus()[0];

  return {
    collectedAt: new Date().toISOString(),
    host: {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      release: os.release(),
      uptimeSec: Math.round(os.uptime()),
      loadAvg: os.loadavg() as [number, number, number],
    },
    cpu: {
      model: firstCpu?.model?.trim() || 'Unknown CPU',
      cores: os.cpus().length,
      usagePercent: averageCpuUsage(cpuStart, cpuEnd),
    },
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedBytes: totalMem - freeMem,
      usedPercent: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : 0,
    },
    disk,
    process: {
      pid: process.pid,
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapTotalBytes: mem.heapTotal,
      heapUsedBytes: mem.heapUsed,
      externalBytes: mem.external,
    },
  };
}
