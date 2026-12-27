const charts = new Map();

const PALETTE = ['#0f766e', '#1d4ed8', '#d97706', '#be123c', '#7c3aed', '#0e7490', '#4d7c0f', '#b45309'];

function destroy(id) {
  const existing = charts.get(id);
  if (existing) {
    existing.destroy();
    charts.delete(id);
  }
}

export function renderPieChart(canvasId, labels, values, title) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === 'undefined') return;
  destroy(canvasId);
  const chart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: labels.map((_, index) => PALETTE[index % PALETTE.length]),
        borderWidth: 0,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom' },
        title: { display: Boolean(title), text: title },
      },
    },
  });
  charts.set(canvasId, chart);
}

export function renderBarChart(canvasId, labels, values, title) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === 'undefined') return;
  destroy(canvasId);
  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: '金額',
        data: values,
        backgroundColor: '#0f766e',
        borderRadius: 8,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        title: { display: Boolean(title), text: title },
      },
      scales: {
        y: { beginAtZero: true },
      },
    },
  });
  charts.set(canvasId, chart);
}

export function destroyAllCharts() {
  for (const id of [...charts.keys()]) destroy(id);
}
