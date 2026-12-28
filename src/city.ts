// What we know about any address without the agent: weather, air, and nearby departures.

export type Place = {
  label: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
};
export type Home = Place & { timezone: string };

export type Weather = {
  timezone: string;
  isDay: boolean;
  temperature: number;
  feelsLike: number;
  summary: string;
  high: number;
  low: number;
  rainChance: number;
  windKmh: number;
  snowDepthCm: number;
};

export type Air = { usAqi: number; pm25: number; level: string };

export type Departure = { line: string; destination: string; minutes: number };
export type Stop = { name: string; url: string; metres: number; mode: string; departures: Departure[] };

const USER_AGENT = "life-dashboard/0.1";
const NEARBY_METRES = 500;
const MAX_STOPS = 3;

async function getJson(url: string): Promise<any> {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}

/** Possible matches for what the user typed, best first. They choose, because the first is often wrong. */
export async function findAddresses(query: string): Promise<Place[]> {
  const params = new URLSearchParams({ q: query, limit: "5", lang: "en" });
  const { features } = await getJson(`https://photon.komoot.io/api/?${params}`);
  const places: Place[] = features.map(({ properties, geometry }: any) => {
    const isTown = properties.type === "city";
    const city = isTown ? properties.name : (properties.city ?? properties.county ?? properties.name);
    const street = [properties.housenumber, properties.street].filter(Boolean).join(" ");
    const parts = [properties.name, street, properties.postcode, city, properties.country].filter(Boolean);
    const [lon, lat] = geometry.coordinates;
    return { label: [...new Set(parts)].join(", "), city, country: properties.country ?? "", lat, lon };
  });
  return places.filter((place, index) => places.findIndex(({ label }) => label === place.label) === index);
}

export async function getWeather({ lat, lon }: Place): Promise<Weather> {
  const { timezone, current, daily } = await getJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=1` +
      "&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,snow_depth" +
      "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max",
  );
  return {
    timezone,
    isDay: current.is_day === 1,
    temperature: current.temperature_2m,
    feelsLike: current.apparent_temperature,
    summary: describeWeather(current.weather_code),
    high: daily.temperature_2m_max[0],
    low: daily.temperature_2m_min[0],
    rainChance: daily.precipitation_probability_max[0] ?? 0,
    windKmh: current.wind_speed_10m,
    snowDepthCm: Math.round((current.snow_depth ?? 0) * 100),
  };
}

/** Open-Meteo uses WMO weather codes. */
function describeWeather(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Showers";
  if (code <= 86) return "Snow showers";
  return "Thunderstorm";
}

export async function getAir({ lat, lon }: Home): Promise<Air> {
  const { current } = await getJson(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5`,
  );
  return { usAqi: current.us_aqi, pm25: current.pm2_5, level: describeAir(current.us_aqi) };
}

/** Bands of the US Air Quality Index. */
export function describeAir(usAqi: number): string {
  if (usAqi <= 50) return "Good";
  if (usAqi <= 100) return "Moderate";
  if (usAqi <= 150) return "Unhealthy for some";
  if (usAqi <= 200) return "Unhealthy";
  if (usAqi <= 300) return "Very unhealthy";
  return "Hazardous";
}

/** Whether we have a live transport source here. Only London so far. */
export function hasDepartures({ lat, lon }: Place): boolean {
  return lat > 51.28 && lat < 51.7 && lon > -0.52 && lon < 0.34;
}

/** Live departures near home. Undefined where we have no transport source yet. */
export async function getDepartures(home: Home): Promise<Stop[] | undefined> {
  return hasDepartures(home) ? getLondonDepartures(home) : undefined;
}

async function getLondonDepartures({ lat, lon }: Home): Promise<Stop[]> {
  const { stopPoints } = await getJson(
    `https://api.tfl.gov.uk/StopPoint?lat=${lat}&lon=${lon}&radius=${NEARBY_METRES}` +
      "&stopTypes=NaptanMetroStation,NaptanPublicBusCoachTram",
  );
  const isStation = (point: any) => point.stopType === "NaptanMetroStation";
  const nearest = [
    ...stopPoints.filter(isStation).slice(0, 2),
    ...stopPoints.filter((point: any) => !isStation(point)).slice(0, 4),
  ];

  const answers = await Promise.allSettled(
    nearest.map(async (point): Promise<Stop> => {
      const arrivals = await getJson(`https://api.tfl.gov.uk/StopPoint/${point.id}/Arrivals`);
      return {
        name: point.commonName.replace(/ Underground Station$/, "") + (point.stopLetter ? ` (${point.stopLetter})` : ""),
        url: `https://tfl.gov.uk/${isStation(point) ? "tube" : "bus"}/stop/${point.id}`,
        metres: Math.round(point.distance),
        mode: point.modes[0] ?? "bus",
        departures: arrivals
          // Leave out services that end here.
          .filter((arrival: any) => !arrival.destinationName || !point.commonName.startsWith(arrival.destinationName))
          .sort((a: any, b: any) => a.timeToStation - b.timeToStation)
          .slice(0, 3)
          .map((arrival: any) => ({
            line: arrival.lineName,
            destination: (arrival.destinationName ?? arrival.towards ?? "").replace(/ Underground Station$/, ""),
            minutes: Math.floor(arrival.timeToStation / 60),
          })),
      };
    }),
  );
  // One slow stop must not hide the others.
  const stops = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []));
  if (!stops.length && answers.length) throw new Error("No stop near home answered");
  return stops.filter((stop) => stop.departures.length > 0).slice(0, MAX_STOPS);
}
