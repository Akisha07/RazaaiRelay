import { Icon } from './Art'
import { classifyForecastHour, forecastTiming, overnightMinimum } from './forecast'

function formatTemperature(value, unit = '°C') {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'Unavailable'
  }
  return `${value.toFixed(1)} ${unit}`
}

function formatCoordinates(latitude, longitude) {
  return `${latitude.toFixed(4)}° N, ${longitude.toFixed(4)}° E`
}

function LocationForecastCard({ location, index, now }) {
  const toneClass = `tile tone${[1, 0, 3][index % 3]}`
  const hourStatus = location.hourlyTime ? classifyForecastHour(location.hourlyTime, now) : null
  const timing = forecastTiming({
    hourlyTime: location.hourlyTime,
    retrievedAt: location.retrievedAt,
    now,
  })
  const overnight = overnightMinimum(location.hourlySeries, { on: now })
  const hourlyLabel = location.hourlyTimeLabel
    ? `At ${location.hourlyTimeLabel}${hourStatus ? ` (${hourStatus})` : ''}`
    : 'Current IST hour'

  return (
    <article className="weather-card">
      <div className="weather-card-head">
        <div className="name">
          <span className={toneClass}>
            <Icon name="thermometer" size={20} />
          </span>
          <div>
            <h3>{location.name}</h3>
            <small>{formatCoordinates(location.latitude, location.longitude)}</small>
          </div>
        </div>
        <div className="weather-date">
          <small>Forecast date</small>
          <span>{location.forecastDateLabel ?? 'Unavailable'}</span>
        </div>
      </div>

      {location.available && timing.outdated && (
        <div className="weather-card-unavailable">
          <Icon name="alert" size={18} />
          <span>Forecast is outdated. Click Refresh Weather for updated Open-Meteo readings.</span>
        </div>
      )}

      {!location.available ? (
        <div className="weather-card-unavailable">
          <Icon name="alert" size={18} />
          <span>{location.error ?? 'Forecast data unavailable for this location.'}</span>
        </div>
      ) : (
        <dl className="weather-stats">
          <div className="weather-stat">
            <dt>
              Temp (2m)
              <small>{hourlyLabel}</small>
            </dt>
            <dd>{formatTemperature(location.temperature2m, location.units.temperature2m)}</dd>
          </div>
          <div className="weather-stat">
            <dt>
              Feels like (apparent)
              <small>{hourlyLabel}</small>
            </dt>
            <dd>{formatTemperature(location.apparentTemperature, location.units.apparentTemperature)}</dd>
          </div>
          <div className="weather-stat">
            <dt>
              Overnight low (18:00–08:00 IST)
              <small>
                {overnight
                  ? `${overnight.samples}/${overnight.expectedSamples} hourly samples${overnight.complete ? '' : ' (partial)'}`
                  : 'Hourly window unavailable'}
              </small>
            </dt>
            <dd>{formatTemperature(overnight?.minimum ?? null, location.units.temperature2m)}</dd>
          </div>
          <div className="weather-stat">
            <dt>
              Calendar-day min
              <small>00:00–23:59 IST</small>
            </dt>
            <dd>{formatTemperature(location.dailyMin, location.units.dailyMin)}</dd>
          </div>
        </dl>
      )}
    </article>
  )
}

export function WeatherSection({ weather, onRefresh, now }) {
  const isLoading = weather.status === 'loading'
  const isError = weather.status === 'error'
  const data = weather.data
  const clockMs = Number.isFinite(now) ? now : data?.retrievedAt?.getTime()
  const cityNames = data?.locations?.map(loc => loc.name).join(' and ') || 'Delhi and Mumbai'

  return (
    <section className="card weather" aria-labelledby="weather-heading" aria-live="polite">
      <div className="row heading weather-head">
        <div>
          <div className="weather-title-row">
            <h2 id="weather-heading">Operational weather forecast</h2>
            <span className="pill weather-source-pill">Source: Open-Meteo</span>
          </div>
          <p className="weather-subtitle">
            Actual Open-Meteo forecasts for {cityNames} (IST). Forecasts support coordinator awareness and are never confirmed field observations.
          </p>
        </div>
        <button
          type="button"
          className="secondary weather-refresh"
          onClick={onRefresh}
          disabled={isLoading}
        >
          <Icon name="refresh" size={15} />
          {isLoading ? 'Refreshing...' : 'Refresh Weather'}
        </button>
      </div>

      {data?.retrievedAtLabel && (
        <div className="weather-meta">
          <span>Retrieved: <b>{data.retrievedAtLabel}</b></span>
          <span>API: Open-Meteo Forecast (2m hourly, 18:00–08:00 overnight &amp; calendar-day min)</span>
        </div>
      )}

      {isLoading && !data && (
        <div className="weather-status">
          Fetching live Open-Meteo weather forecasts for {cityNames}...
        </div>
      )}

      {isError && (
        <div className="weather-error" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <p className="weather-error-title">Weather data unavailable</p>
            <p>{weather.error || 'Could not retrieve weather forecast from Open-Meteo.'}</p>
            {weather.attemptedAtLabel && (
              <small>Last attempt: {weather.attemptedAtLabel}</small>
            )}
          </div>
        </div>
      )}

      {data && !isError && (
        <div className="weather-grid">
          {data.locations.map((location, index) => (
            <LocationForecastCard
              key={location.id}
              location={location}
              index={index}
              now={clockMs}
            />
          ))}
        </div>
      )}

      <p className="note weather-note">
        <Icon name="snow" size={15} />
        City-centre reference points (~1 km) share forecasts across each city’s relief sites. Calendar-day minimum reflects 00:00–23:59 IST, distinct from the 18:00–08:00 IST overnight window.
      </p>
    </section>
  )
}
