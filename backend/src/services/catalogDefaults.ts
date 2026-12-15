import type { CatalogItem, ClubProfile } from '../types/domain.js';

export const DEV_TEST_ITEM_ID = 'con-prueba-codi-1c';

export const CLUB_PRESETS: ClubProfile[] = [
  {
    id: 'club-metropolitano',
    clubName: 'Club Atlético Metropolitano',
    shortName: 'Metropolitano',
    stadiumName: 'Estadio Metropolitano',
    city: 'Ciudad de México',
    eventName: 'Jornada 14 · Atlético Metropolitano vs. Real Pacífico',
    eventDate: 'Sábado · 20:00 hrs',
    emblem: 'AM',
    logoUrl: null,
    primaryColor: '#0f766e',
    accentColor: '#10b981',
    tagline:
      'Taquilla oficial, alimentos sin filas y tienda del club con CoDi 0% comisión',
    stadiumAddress: 'Av. Estadio Olímpico 450, Coyoacán, CDMX',
    supportEmail: 'taquilla@atleticometropolitano.mx',
    websiteUrl: 'https://atleticometropolitano.mx',
    socialHandle: '@AtleticoMetroFC',
  },
  {
    id: 'club-rayos-norte',
    clubName: 'Rayos del Norte FC',
    shortName: 'Rayos Norte',
    stadiumName: 'Estadio Arena Norte',
    city: 'Monterrey, N.L.',
    eventName: 'Clásico Regio · Rayos del Norte vs. Tigres del Valle',
    eventDate: 'Domingo · 19:00 hrs',
    emblem: 'RN',
    logoUrl: null,
    primaryColor: '#1d4ed8',
    accentColor: '#38bdf8',
    tagline:
      'Experiencia digital del estadio: boletos QR, barra express y merch oficial',
    stadiumAddress: 'Blvd. Arena Norte 1200, Guadalupe, N.L.',
    supportEmail: 'aficion@rayosdelnorte.mx',
    websiteUrl: 'https://rayosdelnorte.mx',
    socialHandle: '@RayosDelNorteFC',
  },
  {
    id: 'club-pacifico',
    clubName: 'Deportivo Pacífico FC',
    shortName: 'Pacífico FC',
    stadiumName: 'Estadio del Puerto',
    city: 'Guadalajara, Jal.',
    eventName: 'Copa Estelar · Deportivo Pacífico vs. Club Sierra',
    eventDate: 'Viernes · 21:00 hrs',
    emblem: 'DP',
    logoUrl: null,
    primaryColor: '#b91c1c',
    accentColor: '#f59e0b',
    tagline:
      'Compra tus entradas, pide desde tu butaca y recoge souvenirs al instante',
    stadiumAddress: 'Circuito del Puerto 880, Zapopan, Jal.',
    supportEmail: 'contacto@deportivopacifico.mx',
    websiteUrl: 'https://deportivopacifico.mx',
    socialHandle: '@DepPacificoFC',
  },
];

export function buildDefaultItems(
  club: ClubProfile,
  options?: { isProduction?: boolean }
): CatalogItem[] {
  const isProduction = options?.isProduction ?? false;
  const devTestItems: CatalogItem[] = isProduction
    ? []
    : [
        {
          id: DEV_TEST_ITEM_ID,
          orderType: 'CONCESSION',
          section: 'FOOD_DRINK',
          name: 'Prueba Real CoDi Pey ($0.01 MXN)',
          description:
            'Artículo simbólico de 1 centavo para validar cobros QR reales con la API de Pey',
          price: 0.01,
          currency: 'MXN',
          category: 'Pruebas Pey Live',
          badge: 'Test $0.01',
          meta: { pickup: 'Demo Pey Live', prepTime: 'Instantáneo' },
        },
      ];

  return [
    ...devTestItems,
    // Entradas / Boletos (TICKET)
    {
      id: 'tkt-platea-baja',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Platea Baja Preferente — ${club.shortName}`,
      description: `Acceso Puerta 4 · Fila G · Vista lateral preferente en ${club.stadiumName}`,
      price: 850,
      currency: 'MXN',
      category: 'Localidades Preferentes',
      badge: 'Más popular',
      stock: 48,
      meta: { gate: 'Puerta 4', section: 'Platea Baja', kickoff: club.eventDate },
    },
    {
      id: 'tkt-cabecera-norte',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Cabecera Local — Porra ${club.shortName}`,
      description:
        'Acceso Puerta 2 · Ambiente de tribuna local · Entrada QR Express',
      price: 420,
      currency: 'MXN',
      category: 'Tribuna General',
      badge: '0% comisión',
      stock: 160,
      meta: {
        gate: 'Puerta 2',
        section: 'Cabecera Local',
        kickoff: club.eventDate,
      },
    },
    {
      id: 'tkt-palco-club',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Zona Club VIP — ${club.stadiumName}`,
      description:
        'Acceso VIP Puerta 1 · Asiento acolchado, lounge y carril prioritario',
      price: 1650,
      currency: 'MXN',
      category: 'Hospitality & VIP',
      badge: 'VIP',
      stock: 14,
      meta: {
        gate: 'Puerta 1 VIP',
        section: 'Zona Club',
        kickoff: club.eventDate,
      },
    },
    {
      id: 'tkt-familiar-sur',
      orderType: 'TICKET',
      section: 'TICKET',
      name: `Pase Doble Familiar Sur — ${club.shortName}`,
      description:
        '2 accesos contiguos en Zona Familiar · Puerta 6 sin filas',
      price: 760,
      currency: 'MXN',
      category: 'Paquetes Familiares',
      badge: '2x1 Especial',
      stock: 30,
      meta: {
        gate: 'Puerta 6',
        section: 'Zona Familiar Sur',
        kickoff: club.eventDate,
      },
    },

    // Alimentos y Bebidas (FOOD_DRINK -> orderType: CONCESSION)
    {
      id: 'con-combo-estadio',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Combo Medio Tiempo (2 Cervezas + Nachos)',
      description:
        '2 vasos 710 ml bien fríos + nachos con queso y jalapeños · Recolección Express',
      price: 290,
      currency: 'MXN',
      category: 'Combos Express',
      badge: 'Top Medio Tiempo',
      meta: { pickup: 'Barra Express Norte', prepTime: '2 min' },
    },
    {
      id: 'con-cerveza-doble',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: `Cerveza Doble en Vaso ${club.shortName} (710 ml)`,
      description: 'Clara u oscura bien fría en vaso conmemorativo reutilizable',
      price: 120,
      currency: 'MXN',
      category: 'Bebidas',
      meta: { pickup: 'Barra Express Norte', prepTime: '1 min' },
    },
    {
      id: 'con-refresco-grande',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Refresco Grande + Agua Mineral',
      description:
        'Bebida fría 750 ml + agua embotellada sin hacer filas en barra',
      price: 85,
      currency: 'MXN',
      category: 'Bebidas',
      meta: { pickup: 'Barra Express Sur', prepTime: '1 min' },
    },
    {
      id: 'con-hotdog-estadio',
      orderType: 'CONCESSION',
      section: 'FOOD_DRINK',
      name: 'Hot Dog Jumbo del Estadio + Papas',
      description: 'Salchicha con tocino, cebolla caramelizada y papas sazonadas',
      price: 110,
      currency: 'MXN',
      category: 'Alimentos',
      meta: { pickup: 'Barra Express Sur', prepTime: '3 min' },
    },

    // Souvenirs / Tienda Oficial del Club (SOUVENIR -> orderType: CONCESSION)
    {
      id: 'mer-jersey-local',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Jersey Oficial Local 2026 — ${club.shortName}`,
      description:
        'Edición partido tela dry-fit respirable con escudo bordado · Recoge en Tienda Oficial',
      price: 1490,
      currency: 'MXN',
      category: 'Indumentaria Oficial',
      badge: 'Nuevo 2026',
      stock: 35,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'CH · M · G · EG' },
    },
    {
      id: 'mer-bufanda-club',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Bufanda Tejida — ${club.clubName}`,
      description:
        'Tejido jacquard doble vista con colores oficiales del equipo y flecos',
      price: 320,
      currency: 'MXN',
      category: 'Accesorios de Tribuna',
      badge: 'Favorito',
      stock: 80,
      meta: { pickup: 'Kiosco Merch Puerta 4', sizes: 'Unitalla' },
    },
    {
      id: 'mer-gorra-estadio',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Gorra Oficial Edición ${club.stadiumName}`,
      description:
        'Visera curva ajustable con escudo metálico en relieve del club',
      price: 490,
      currency: 'MXN',
      category: 'Accesorios de Tribuna',
      stock: 42,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'Ajustable' },
    },
    {
      id: 'mer-balon-conmemorativo',
      orderType: 'CONCESSION',
      section: 'SOUVENIR',
      name: `Balón Conmemorativo — ${club.shortName}`,
      description:
        'Balón #5 edición de colección con escudo y sello del partido',
      price: 580,
      currency: 'MXN',
      category: 'Coleccionables',
      badge: 'Edición Limitada',
      stock: 20,
      meta: { pickup: 'Tienda Oficial Explanada', sizes: 'Talla #5' },
    },
  ];
}
