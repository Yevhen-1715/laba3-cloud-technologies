export const schema = `
CREATE TABLE IF NOT EXISTS measurements (
  sensor_id    text             NOT NULL,
  measured_at  timestamptz      NOT NULL,
  sensor_type  text             NOT NULL
               CHECK (sensor_type IN ('temperature', 'humidity', 'illuminance', 'camera')),
  value        double precision NOT NULL,   -- у базовій одиниці: C, %, lx, B
  unit         text             NOT NULL,
  raw_value    double precision NOT NULL,   -- як надіслав датчик
  raw_unit     text             NOT NULL,
  lat          double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon          double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  delta        double precision,            -- відхилення від попереднього вимірювання
  anomaly      text,                        -- NULL, якщо все гаразд
  object_key   text,                        -- ключ знімка в S3, лише для camera
  message_id   text             NOT NULL,
  processed_at timestamptz      NOT NULL DEFAULT now(),

  -- Ключ ідемпотентності і водночас індекс для історії за датчиком і часом
  PRIMARY KEY (sensor_id, measured_at),
  CHECK ((sensor_type = 'camera') = (object_key IS NOT NULL))
);
`;
