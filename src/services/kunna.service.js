function getTimeRange() {
    const now = new Date();
    const predictionDate = new Date(now);
    predictionDate.setHours(0, 0, 0, 0);

    // Antes de las 23:00 predecimos hoy; desde las 23:00 predecimos mañana
    if (now.getHours() >= 23) {
        predictionDate.setDate(predictionDate.getDate() + 1);
    }

    // Fin exclusivo (clase 27/11 y esquema persistencia.pdf): [predictionDate - 3d, predictionDate)
    const end = new Date(predictionDate);
    const start = new Date(end);
    start.setDate(start.getDate() - 3);

    return { start, end, predictionDate };
}

async function fetchKunna(timeStart, timeEnd) {
    const url = process.env.KUNNA_URL;
    const headers = {
        'Content-Type': 'application/json',
        'x-token-open-api': process.env.TOKEN
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        aggregation: {
            operations: 'sum',
            interval_minutes: 1440,
            group_by: 'device_id'
        },
        filters: [
            { field: 'device_id', values: [process.env.KUNNA_ALIAS] },
            { field: 'magnitude', values: ['electricityfacility'] }
        ],
        export_format: 'json'
    };

    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    return await response.json();
}

function processMeasurements(data) {
    const records = data?.data?.records;
    if (!Array.isArray(records)) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    const measurements = records
        .map(r => ({
            timestamp: new Date(r.timestamp),
            consumption: Number(r.value)
        }))
        .sort((a, b) => b.timestamp - a.timestamp); // más reciente primero

    if (measurements.length < 3) {
        throw new Error(`Expected 3 measurements, got ${measurements.length}`);
    }

    return measurements.slice(0, 3);
}

function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getHours();                // 0-23
    const dia_semana = (predictionDate.getDay() + 6) % 7;  // JS Dom=0 -> Python Lun=0
    const mes = predictionDate.getMonth() + 1;             // JS 0-11 -> Python 1-12
    const dia_mes = predictionDate.getDate();              // 1-31

    return [consumo_t, consumo_t_1, consumo_t_2, hora, dia_semana, mes, dia_mes];
}

async function acquireSample() {
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);
    const measurements = processMeasurements(data);
    const features = buildFeatures(measurements, timeRange.predictionDate);

    return {
        source: 'KUNNA',
        deviceId: process.env.KUNNA_ALIAS,
        magnitude: 'electricityfacility',
        metric: 'kWh',
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements,
        features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample
};
