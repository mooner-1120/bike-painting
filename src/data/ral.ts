// RAL 클래식 근사 HEX (모니터 표시용 근사치 — 실제 도료와 다를 수 있음)
import { hexToRgb } from '../engine/color';

export const RAL: { code: string; name: string; hex: string }[] = [
  { code: 'RAL 1003', name: '시그널 옐로', hex: '#F9A800' },
  { code: 'RAL 1013', name: '오이스터 화이트', hex: '#E3D9C6' },
  { code: 'RAL 1015', name: '라이트 아이보리', hex: '#E6D2B5' },
  { code: 'RAL 1018', name: '징크 옐로', hex: '#F3E03B' },
  { code: 'RAL 1023', name: '트래픽 옐로', hex: '#F7B500' },
  { code: 'RAL 1026', name: '루미너스 옐로', hex: '#FFFF00' },
  { code: 'RAL 2004', name: '퓨어 오렌지', hex: '#E25303' },
  { code: 'RAL 2005', name: '루미너스 오렌지', hex: '#FF4D06' },
  { code: 'RAL 2008', name: '브라이트 레드 오렌지', hex: '#ED6B21' },
  { code: 'RAL 3000', name: '플레임 레드', hex: '#A72920' },
  { code: 'RAL 3002', name: '카민 레드', hex: '#9B2321' },
  { code: 'RAL 3003', name: '루비 레드', hex: '#861A22' },
  { code: 'RAL 3004', name: '퍼플 레드', hex: '#6B1C23' },
  { code: 'RAL 3005', name: '와인 레드', hex: '#59191F' },
  { code: 'RAL 3015', name: '라이트 핑크', hex: '#D8A0A6' },
  { code: 'RAL 3020', name: '트래픽 레드', hex: '#C1121C' },
  { code: 'RAL 3024', name: '루미너스 레드', hex: '#F80000' },
  { code: 'RAL 4005', name: '블루 라일락', hex: '#76689A' },
  { code: 'RAL 4006', name: '트래픽 퍼플', hex: '#903373' },
  { code: 'RAL 5002', name: '울트라마린 블루', hex: '#20214F' },
  { code: 'RAL 5005', name: '시그널 블루', hex: '#1E2460' },
  { code: 'RAL 5010', name: '젠티안 블루', hex: '#0E294B' },
  { code: 'RAL 5012', name: '라이트 블루', hex: '#0089B6' },
  { code: 'RAL 5015', name: '스카이 블루', hex: '#2271B3' },
  { code: 'RAL 5017', name: '트래픽 블루', hex: '#063971' },
  { code: 'RAL 5018', name: '터쿼이즈 블루', hex: '#3F888F' },
  { code: 'RAL 5024', name: '파스텔 블루', hex: '#5D9B9B' },
  { code: 'RAL 6005', name: '모스 그린', hex: '#114232' },
  { code: 'RAL 6011', name: '레세다 그린', hex: '#587246' },
  { code: 'RAL 6018', name: '옐로 그린', hex: '#57A639' },
  { code: 'RAL 6019', name: '파스텔 그린', hex: '#BDECB6' },
  { code: 'RAL 6027', name: '라이트 그린', hex: '#84C3BE' },
  { code: 'RAL 6029', name: '민트 그린', hex: '#20603D' },
  { code: 'RAL 6032', name: '시그널 그린', hex: '#317F43' },
  { code: 'RAL 7016', name: '안트라사이트 그레이', hex: '#293133' },
  { code: 'RAL 7021', name: '블랙 그레이', hex: '#23282B' },
  { code: 'RAL 7035', name: '라이트 그레이', hex: '#D7D7D7' },
  { code: 'RAL 7037', name: '더스티 그레이', hex: '#7D7F7D' },
  { code: 'RAL 7040', name: '윈도우 그레이', hex: '#9DA1AA' },
  { code: 'RAL 7044', name: '실크 그레이', hex: '#CAC4B0' },
  { code: 'RAL 8017', name: '초콜릿 브라운', hex: '#45322E' },
  { code: 'RAL 8023', name: '오렌지 브라운', hex: '#A65E2E' },
  { code: 'RAL 9001', name: '크림', hex: '#FDF4E3' },
  { code: 'RAL 9003', name: '시그널 화이트', hex: '#F4F4F4' },
  { code: 'RAL 9005', name: '젯 블랙', hex: '#0A0A0A' },
  { code: 'RAL 9006', name: '화이트 알루미늄', hex: '#A5A5A5' },
  { code: 'RAL 9007', name: '그레이 알루미늄', hex: '#8F8F8F' },
  { code: 'RAL 9010', name: '퓨어 화이트', hex: '#FFFFFF' },
  { code: 'RAL 9016', name: '트래픽 화이트', hex: '#F6F6F6' },
];

export function nearestRal(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  let best = RAL[0], bd = Infinity;
  for (const c of RAL) {
    const [r2, g2, b2] = hexToRgb(c.hex);
    const d = (r - r2) ** 2 * 0.3 + (g - g2) ** 2 * 0.59 + (b - b2) ** 2 * 0.11;
    if (d < bd) { bd = d; best = c; }
  }
  return { ...best, distance: Math.sqrt(bd) };
}
