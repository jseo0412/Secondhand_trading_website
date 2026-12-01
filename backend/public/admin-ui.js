const status = document.getElementById('admin-status');

try {
  const response = await fetch('/api/admin/analytics');
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  document.getElementById('analytics-panel').hidden = false;
  if (data.reportUrl) {
    const report = document.getElementById('analytics-report');
    report.href = data.reportUrl;
    report.hidden = false;
  }
  if (!data.configured || !data.reportUrl) status.textContent = 'GA4 측정 ID와 보고서 링크 설정을 확인해 주세요.';
} catch (error) {
  status.textContent = error.message || '서비스 이용 현황을 열 수 없어요.';
}
