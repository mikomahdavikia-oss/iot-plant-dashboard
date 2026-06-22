// ============================================================
//  Smart Plant Monitor — app.js
//  Supports both SIMULATION mode and real ESP32 connection
// ============================================================

// ===== KONFIGURASI KONEKSI =====
// Ganti ke false & isi IP ESP32 saat sudah siap konek
const CONFIG = {
    SIMULATION_MODE: true,              // true = data dummy, false = ambil dari ESP32
    ESP32_IP: "192.168.1.100",          // Ganti dengan IP ESP32 kamu
    FETCH_INTERVAL: 2500,               // interval fetch data (ms)
    MAX_HISTORY: 30                     // max data point di chart
};

// ===== STATE (matches ESP32 JSON structure) =====
const state = {
    sensor: {
        temperature: 28.5,
        humidity: 65,
        soil_status: "kering",
        soil_raw: 420,
        timestamp: new Date().toISOString()
    },
    pump: {
        mode: "auto",
        status: "OFF"
    },
    device_online: true
};

// History buffers for chart
const history = { labels: [], temperature: [], humidity: [] };

// ===== THRESHOLDS =====
const THRESHOLDS = {
    temp: { low: 20, high: 30, extreme: 34 },
    humid: { low: 40, high: 80, extreme: 90 },
    soil_wet: 500
};

// ===== DOM REFERENCES =====
const $ = (sel) => document.querySelector(sel);
const DOM = {
    clock: $('#clock'), statusDot: $('#status-dot'), statusText: $('#status-text'),
    deviceStatus: $('#device-status'),
    tempValue: $('#temp-value'), tempGauge: $('#temp-gauge'), tempBadge: $('#temp-badge'),
    humidValue: $('#humid-value'), humidGauge: $('#humid-gauge'), humidBadge: $('#humid-badge'),
    soilDisplay: document.querySelector('.soil-display'),
    soilStatusText: $('#soil-status-text'), soilBar: $('#soil-bar'),
    soilRawValue: $('#soil-raw-value'), soilPercent: $('#soil-percent-value'),
    pumpBadge: $('#pump-badge'), pumpStatusText: $('#pump-status-text'),
    pumpRing: document.querySelector('.pump-ring'),
    btnAuto: $('#btn-auto'), btnManual: $('#btn-manual'),
    autoInfo: $('#auto-info'), manualControls: $('#manual-controls'),
    btnPumpOn: $('#btn-pump-on'), btnPumpOff: $('#btn-pump-off')
};

// ===== GAUGE HELPERS =====
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 52;

function setGauge(el, percent) {
    const offset = GAUGE_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, percent)) / 100);
    el.style.strokeDashoffset = offset;
}

function getTempInfo(v) {
    if (v < 20) return { color: '#3b9eff', cls: 'warning', label: 'Dingin' };
    if (v <= 30) return { color: '#00d4aa', cls: '', label: 'Normal' };
    if (v <= 34) return { color: '#f5a623', cls: 'warning', label: 'Waspada' };
    return { color: '#ff4d6a', cls: 'danger', label: 'Ekstrem!' };
}

function getHumidInfo(v) {
    if (v < 40) return { color: '#f5a623', cls: 'warning', label: 'Terlalu Kering' };
    if (v <= 80) return { color: '#00d4aa', cls: '', label: 'Normal' };
    if (v <= 90) return { color: '#f5a623', cls: 'warning', label: 'Agak Lembap' };
    return { color: '#ff4d6a', cls: 'danger', label: 'Terlalu Lembap' };
}

// ===== LOGIKA POMPA OTOMATIS (terpisah, mudah di-edit) =====
function autoPumpLogic(sensorData) {
    return sensorData.soil_status === "kering" ? "ON" : "OFF";
}

// ===== DATA SOURCE: SIMULATION =====
function generateSimulatedData() {
    const prev = state.sensor;
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const rand = (min, max) => Math.random() * (max - min) + min;

    state.sensor.temperature = parseFloat(clamp(prev.temperature + rand(-0.8, 0.8), 24, 34).toFixed(1));
    state.sensor.humidity = Math.round(clamp(prev.humidity + rand(-2, 2), 40, 90));
    state.sensor.soil_raw = Math.round(clamp(prev.soil_raw + rand(-30, 30), 300, 700));
    state.sensor.soil_status = state.sensor.soil_raw >= THRESHOLDS.soil_wet ? "basah" : "kering";
    state.sensor.timestamp = new Date().toISOString();
    state.device_online = Math.random() > 0.03;

    if (state.pump.mode === "auto") {
        state.pump.status = autoPumpLogic(state.sensor);
    }
}

// ===== DATA SOURCE: ESP32 =====
async function fetchFromESP32() {
    try {
        const url = `http://${CONFIG.ESP32_IP}/api/data`;
        const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
        const data = await res.json();

        // Update state dari response ESP32
        state.sensor = data.sensor;
        state.pump = data.pump;
        state.device_online = true;
    } catch (err) {
        console.warn("⚠️ Gagal fetch dari ESP32:", err.message);
        state.device_online = false;
    }
}

// Kirim perintah pompa ke ESP32
async function sendPumpCommand(mode, status) {
    if (CONFIG.SIMULATION_MODE) {
        state.pump.mode = mode;
        if (mode === "manual") state.pump.status = status;
        if (mode === "auto") state.pump.status = autoPumpLogic(state.sensor);
        renderModeUI();
        renderPump();
        return;
    }

    try {
        const url = `http://${CONFIG.ESP32_IP}/api/pump`;
        const body = JSON.stringify({ mode, status });
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            signal: AbortSignal.timeout(3000)
        });
        const data = await res.json();
        state.pump = data.pump;
        state.sensor = data.sensor;
    } catch (err) {
        console.warn("⚠️ Gagal kirim perintah pompa:", err.message);
    }
    renderModeUI();
    renderPump();
}

// ===== RENDER FUNCTIONS =====
function renderClock() {
    DOM.clock.textContent = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderDeviceStatus() {
    const on = state.device_online;
    DOM.statusDot.className = `status-dot ${on ? 'online' : 'offline'}`;
    DOM.statusText.textContent = on ? 'Device Online' : 'Device Offline';
    DOM.deviceStatus.className = `device-status ${on ? '' : 'offline'}`;
}

function renderTemperature() {
    const v = state.sensor.temperature;
    DOM.tempValue.textContent = v.toFixed(1);
    setGauge(DOM.tempGauge, ((v - 15) / 30) * 100);
    const info = getTempInfo(v);
    DOM.tempGauge.style.stroke = info.color;
    DOM.tempGauge.style.filter = `drop-shadow(0 0 6px ${info.color}40)`;
    DOM.tempBadge.className = `status-badge ${info.cls}`;
    DOM.tempBadge.querySelector('.badge-text').textContent = info.label;
}

function renderHumidity() {
    const v = state.sensor.humidity;
    DOM.humidValue.textContent = Math.round(v);
    setGauge(DOM.humidGauge, v);
    const info = getHumidInfo(v);
    DOM.humidGauge.style.stroke = info.color;
    DOM.humidGauge.style.filter = `drop-shadow(0 0 6px ${info.color}40)`;
    DOM.humidBadge.className = `status-badge ${info.cls}`;
    DOM.humidBadge.querySelector('.badge-text').textContent = info.label;
}

function renderSoil() {
    const raw = state.sensor.soil_raw;
    const wet = state.sensor.soil_status === "basah";
    const pct = Math.round((raw / 1023) * 100);

    DOM.soilStatusText.textContent = wet ? "Basah 💧" : "Kering 🏜️";
    DOM.soilStatusText.className = `soil-value ${wet ? "wet-text" : "dry-text"}`;
    DOM.soilDisplay.className = `soil-display ${wet ? "wet" : "dry"}`;
    DOM.soilBar.style.width = pct + '%';
    DOM.soilRawValue.textContent = `${raw} / 1023`;
    DOM.soilPercent.textContent = `${pct}%`;
}

function renderPump() {
    const on = state.pump.status === "ON";
    DOM.pumpStatusText.textContent = on ? "ON" : "OFF";
    DOM.pumpBadge.className = `pump-badge ${on ? "on" : ""}`;
    DOM.pumpRing.className = `pump-ring ${on ? "active" : ""}`;
}

function renderModeUI() {
    const isAuto = state.pump.mode === "auto";
    DOM.btnAuto.classList.toggle('active', isAuto);
    DOM.btnManual.classList.toggle('active', !isAuto);
    DOM.autoInfo.style.display = isAuto ? 'flex' : 'none';
    DOM.manualControls.classList.toggle('hidden', isAuto);
}

function renderAll() {
    renderClock();
    renderDeviceStatus();
    renderTemperature();
    renderHumidity();
    renderSoil();
    renderPump();
}

// ===== CHART =====
let sensorChart;

function initChart() {
    const ctx = document.getElementById('sensorChart').getContext('2d');
    const rand = (min, max) => parseFloat((Math.random() * (max - min) + min).toFixed(1));

    // Pre-fill initial data
    const now = new Date();
    for (let i = CONFIG.MAX_HISTORY - 1; i >= 0; i--) {
        const t = new Date(now.getTime() - i * CONFIG.FETCH_INTERVAL);
        history.labels.push(t.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        history.temperature.push(rand(26, 31));
        history.humidity.push(rand(50, 75));
    }

    sensorChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: history.labels,
            datasets: [
                {
                    label: 'Suhu (°C)', data: history.temperature,
                    borderColor: '#ff6b35', backgroundColor: 'rgba(255,107,53,0.08)',
                    borderWidth: 2.5, fill: true, tension: 0.4,
                    pointRadius: 0, pointHoverRadius: 5, pointHoverBackgroundColor: '#ff6b35'
                },
                {
                    label: 'Kelembapan (%)', data: history.humidity,
                    borderColor: '#3b9eff', backgroundColor: 'rgba(59,158,255,0.08)',
                    borderWidth: 2.5, fill: true, tension: 0.4,
                    pointRadius: 0, pointHoverRadius: 5, pointHoverBackgroundColor: '#3b9eff'
                }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(12,24,41,0.95)', titleColor: '#eaf4f4', bodyColor: '#eaf4f4',
                    borderColor: 'rgba(0,212,170,0.2)', borderWidth: 1, cornerRadius: 10, padding: 12,
                    titleFont: { family: 'Inter', weight: '600' }, bodyFont: { family: 'Inter' }
                }
            },
            scales: {
                x: {
                    ticks: { color: 'rgba(234,244,244,0.3)', font: { size: 10, family: 'Inter' }, maxRotation: 0, maxTicksLimit: 8 },
                    grid: { color: 'rgba(255,255,255,0.04)' }, border: { color: 'rgba(255,255,255,0.06)' }
                },
                y: {
                    ticks: { color: 'rgba(234,244,244,0.3)', font: { size: 10, family: 'Inter' } },
                    grid: { color: 'rgba(255,255,255,0.04)' }, border: { color: 'rgba(255,255,255,0.06)' },
                    min: 20, max: 100
                }
            },
            animation: { duration: 600, easing: 'easeInOutQuart' }
        }
    });
}

function updateChart() {
    const label = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    history.labels.push(label);
    history.temperature.push(state.sensor.temperature);
    history.humidity.push(state.sensor.humidity);

    if (history.labels.length > CONFIG.MAX_HISTORY) {
        history.labels.shift();
        history.temperature.shift();
        history.humidity.shift();
    }

    sensorChart.data.labels = history.labels;
    sensorChart.data.datasets[0].data = history.temperature;
    sensorChart.data.datasets[1].data = history.humidity;
    sensorChart.update('none');
}

// ===== EVENT HANDLERS =====
function setupEvents() {
    DOM.btnAuto.addEventListener('click', () => sendPumpCommand("auto", state.pump.status));
    DOM.btnManual.addEventListener('click', () => sendPumpCommand("manual", state.pump.status));
    DOM.btnPumpOn.addEventListener('click', () => sendPumpCommand("manual", "ON"));
    DOM.btnPumpOff.addEventListener('click', () => sendPumpCommand("manual", "OFF"));
}

// ===== MAIN TICK =====
async function tick() {
    if (CONFIG.SIMULATION_MODE) {
        generateSimulatedData();
    } else {
        await fetchFromESP32();
    }
    renderAll();
    updateChart();
}

// ===== INIT =====
document.addEventListener('DOMContentLoaded', () => {
    console.log(`🌱 Smart Plant Monitor — Mode: ${CONFIG.SIMULATION_MODE ? 'SIMULASI' : 'ESP32 (' + CONFIG.ESP32_IP + ')'}`);
    initChart();
    setupEvents();
    renderModeUI();
    renderAll();
    setInterval(tick, CONFIG.FETCH_INTERVAL);
    setInterval(renderClock, 1000);
});
