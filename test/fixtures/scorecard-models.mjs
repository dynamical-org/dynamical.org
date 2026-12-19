// Published model names and maximum forecast hours for independent scorecard
// comparisons. Keep these independent of the browser's eligibility and ranks.
export const forecastModels = [
  ["GFS", "NOAA GFS", 384, "noaa-gfs-forecast"],
  ["GEFS", "NOAA GEFS", 840, "noaa-gefs-forecast-35-day"],
  ["HRRR", "NOAA HRRR", 48, "noaa-hrrr-forecast-48-hour"],
  ["RRFS", "NOAA RRFS, virtual", 84, "noaa-rrfs-forecast-84-hour-virtual"],
  ["RRFS ENS", "NOAA RRFS ENS, virtual", 60, "noaa-rrfs-ens-forecast-virtual"],
  ["REFS", "NOAA REFS, virtual", 60, "noaa-refs-forecast-hourly-virtual"],
  ["IFS ENS", "ECMWF IFS ENS", 360, "ecmwf-ifs-ens-forecast-15-day-0-25-degree"],
  ["AIFS", "ECMWF AIFS Single", 360, "ecmwf-aifs-single-forecast"],
  ["AIFS ENS", "ECMWF AIFS ENS", 360, "ecmwf-aifs-ens-forecast"],
  ["HRDPS", "ECCC HRDPS", 48, "eccc-hrdps-forecast"],
  ["WN2", "Google WeatherNext 2, virtual", 360, "google-weathernext2-forecast-operational-virtual"],
  ["WN3", "Google WeatherNext 3, 15 day, 0.1 degree, virtual", 360, "google-weathernext3-forecast-15-day-0-1-degree-virtual"],
  ["WN3 stn", "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", 360, "google-weathernext3-forecast-15-day-0-05-degree-virtual"],
  ["WN3 48h", "Google WeatherNext 3, 48 hour, 0.1 degree, virtual", 48, "google-weathernext3-forecast-48-hour-0-1-degree-virtual"],
  ["WN3 48h stn", "Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual", 48, "google-weathernext3-forecast-48-hour-0-05-degree-virtual"],
];
