export const fixtures = {
  passage:['Pipe crossing · click wall','Buisdoorvoer · klik muur','↕'],
  cold:['Cold manifold','Collector koud','KW'], hot:['Hot manifold','Collector warm','WW'], rain:['Rainwater manifold','Collector regenwater','RW'],
  basin:['Basin','Lavabo','LV'], shower:['Shower','Douche','DO'], bath:['Bath','Bad','BA'], sink:['Kitchen sink','Keukenkraan','KE'],
  toilet:['Toilet','Toilet','WC'], washer:['Washing machine','Wasmachine','WM'], tap:['Cold tap','Koudwaterkraan','K'],
  rainToilet:['Rainwater toilet','Toilet regenwater','WC-R'], rainWasher:['Rainwater washer','Wasmachine regenwater','WM-R'],
  rainTap:['Rainwater tap','Regenwaterkraan','R']
} as const
export type Fixture = keyof typeof fixtures
