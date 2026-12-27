import { expect, test } from '@playwright/test';
import { ADMIN } from './account.mjs';

// scripts/seed.js: 중2 A반 (월/수) with 홍길동, 김철수 and 이영희, one lesson on 2026-09-14.
const DAY = '2026-09-16';

test('로그인 → 수업 기록 저장 → 결석 처리 → 일일 보고서', async ({ page }) => {
  await page.goto('/today');
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('이메일').fill(ADMIN.email);
  await page.getByLabel('비밀번호', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: '들어가기' }).click();
  await expect(page.getByRole('heading', { name: '오늘', exact: true })).toBeVisible();

  await page.goto(`/today?date=${DAY}`);
  await page.getByRole('button', { name: /중2 A반.*기록 전/ }).click();
  await expect(page.getByRole('heading', { name: '중2 A반' })).toBeVisible();

  const attendance = (name) => page.getByRole('group', { name: `${name} 출결` });
  const concentration = (name) => page.getByRole('group', { name: `${name} 집중도` });
  const saveButton = page.getByRole('button', { name: '저장', exact: true });

  await test.step('기록을 적고 저장한다', async () => {
    await page.getByLabel('진도', { exact: true }).fill('닮음의 뜻');
    await page.getByRole('button', { name: '오늘 낼 숙제 추가' }).click();
    await page.getByLabel('오늘 낼 숙제 1', { exact: true }).fill('교재 80쪽');
    await page.getByLabel('오늘 테스트를 봤어요').check();
    await page.getByLabel('만점', { exact: true }).fill('10');
    for (const [name, score] of [['홍길동', '9'], ['김철수', '7']]) {
      await page.getByLabel(`${name} 점수`).fill(score);
      await concentration(name).getByRole('button', { name: 'A', exact: true }).click();
    }
    await saveButton.click();
    await expect(page.getByText('✓ 저장됨').first()).toBeVisible();
  });

  await test.step('한 명을 결석으로 바꾸고 다시 저장한다', async () => {
    await attendance('김철수').getByRole('button', { name: '결석' }).click();
    await expect(page.getByLabel('김철수 점수')).toHaveCount(0);
    await saveButton.click();
    await expect(page.getByText('✓ 저장됨').first()).toBeVisible();
  });

  await test.step('새로 열어도 저장한 그대로다', async () => {
    await page.reload();
    await expect(attendance('김철수').getByRole('button', { name: '결석' })).toHaveAttribute('aria-pressed', 'true');
    await expect(attendance('홍길동').getByRole('button', { name: '출석' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('홍길동 점수')).toHaveValue('9');
  });

  await test.step('일일 보고서에 결석과 점수가 그대로 나온다', async () => {
    await page.getByRole('button', { name: '일일 보고서' }).click();
    const report = (name) => page.getByRole('dialog').getByRole('article').filter({ hasText: `오늘 ${name} 학생 학습 알림입니다.` });
    await expect(report('홍길동')).toContainText('1. 테스트: 9');
    await expect(report('홍길동')).toContainText('닮음의 뜻');
    await expect(report('홍길동')).toContainText('교재 80쪽');
    await expect(report('홍길동')).not.toContainText('결석');
    await expect(report('김철수')).toContainText('오늘 수업에 결석했습니다.');
    await expect(report('김철수')).toContainText('1. 테스트: 결석');
    await expect(report('김철수')).toContainText('2. 과제 이행률: 결석');
  });
});
