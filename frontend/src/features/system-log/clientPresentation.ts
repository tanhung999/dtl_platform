const browsers: Array<[string, RegExp]> = [
  ['Microsoft Edge', /\b(?:Edg|EdgA|EdgiOS|Edge)\/([\d.]+)/],
  ['Samsung Internet', /\bSamsungBrowser\/([\d.]+)/],
  ['Opera', /\b(?:OPR|Opera)\/([\d.]+)/],
  ['Cốc Cốc', /\b(?:coc_coc_browser|CocCoc)\/([\d.]+)/i],
  ['Google Chrome', /\b(?:Chrome|CriOS)\/([\d.]+)/],
  ['Mozilla Firefox', /\b(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Safari', /\bVersion\/([\d.]+).*Safari\//],
];

function describeDevice(agent: string): { system: string; device: string } {
  if (/iPhone/.test(agent)) return { system: 'iOS', device: 'iPhone' };
  if (/iPad|Macintosh.*Mobile\//.test(agent)) return { system: 'iPadOS', device: 'iPad' };
  if (/Android/.test(agent)) return { system: 'Android', device: /Mobile/.test(agent) ? 'Điện thoại' : 'Thiết bị Android' };
  if (/Windows Phone/.test(agent)) return { system: 'Windows Phone', device: 'Điện thoại' };
  if (/Windows/.test(agent)) return { system: 'Windows', device: 'Máy tính' };
  if (/CrOS/.test(agent)) return { system: 'ChromeOS', device: 'Máy tính' };
  if (/Macintosh/.test(agent)) return { system: 'macOS', device: 'Máy tính' };
  if (/Linux/.test(agent)) return { system: 'Linux', device: 'Máy tính' };
  return { system: 'Chưa xác định', device: 'Chưa xác định' };
}

export function describeLogClient(entry: { client_ip?: string | null; user_agent?: string | null }) {
  const ip = entry.client_ip || 'Chưa ghi nhận';
  const agent = entry.user_agent;
  if (!agent) return { ip, browser: 'Chưa ghi nhận', system: 'Chưa ghi nhận', device: 'Chưa ghi nhận' };
  let browser = 'Chưa xác định';
  for (const [name, pattern] of browsers) {
    const version = agent.match(pattern)?.[1];
    if (!version) continue;
    browser = `${name} ${version}`;
    break;
  }
  return { ip, browser, ...describeDevice(agent) };
}
