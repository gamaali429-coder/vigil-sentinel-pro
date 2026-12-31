/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Operations workspaces — one entry per country.
 *
 * The workspace selector on the sign-in screen lets an operator declare which
 * regional hub they are signing into. It is used to label the session, show the
 * local timezone on the auth card and pre-filter the region shown in the footer.
 *
 * Grouped by continent so a long list stays navigable. Offsets are the country's
 * principal timezone; countries spanning several zones use their capital.
 */

export interface Workspace {
  id: string;
  country: string;
  code: string;
  offset: string;
  region: string;
}

export const WORKSPACE_GROUPS: { region: string; workspaces: Workspace[] }[] = [
  {
    region: "Asia · South",
    workspaces: [
      { id: "pk", country: "Pakistan", code: "PK", offset: "UTC+5", region: "Asia · South" },
      { id: "in", country: "India", code: "IN", offset: "UTC+5:30", region: "Asia · South" },
      { id: "bd", country: "Bangladesh", code: "BD", offset: "UTC+6", region: "Asia · South" },
      { id: "lk", country: "Sri Lanka", code: "LK", offset: "UTC+5:30", region: "Asia · South" },
      { id: "np", country: "Nepal", code: "NP", offset: "UTC+5:45", region: "Asia · South" },
      { id: "bt", country: "Bhutan", code: "BT", offset: "UTC+6", region: "Asia · South" },
      { id: "mv", country: "Maldives", code: "MV", offset: "UTC+5", region: "Asia · South" },
      { id: "af", country: "Afghanistan", code: "AF", offset: "UTC+4:30", region: "Asia · South" },
    ],
  },
  {
    region: "Asia · East & Southeast",
    workspaces: [
      { id: "cn", country: "China", code: "CN", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "jp", country: "Japan", code: "JP", offset: "UTC+9", region: "Asia · East & Southeast" },
      { id: "kr", country: "South Korea", code: "KR", offset: "UTC+9", region: "Asia · East & Southeast" },
      { id: "kp", country: "North Korea", code: "KP", offset: "UTC+9", region: "Asia · East & Southeast" },
      { id: "tw", country: "Taiwan", code: "TW", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "hk", country: "Hong Kong", code: "HK", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "mn", country: "Mongolia", code: "MN", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "sg", country: "Singapore", code: "SG", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "my", country: "Malaysia", code: "MY", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "id", country: "Indonesia", code: "ID", offset: "UTC+7", region: "Asia · East & Southeast" },
      { id: "th", country: "Thailand", code: "TH", offset: "UTC+7", region: "Asia · East & Southeast" },
      { id: "vn", country: "Vietnam", code: "VN", offset: "UTC+7", region: "Asia · East & Southeast" },
      { id: "ph", country: "Philippines", code: "PH", offset: "UTC+8", region: "Asia · East & Southeast" },
      { id: "kh", country: "Cambodia", code: "KH", offset: "UTC+7", region: "Asia · East & Southeast" },
      { id: "la", country: "Laos", code: "LA", offset: "UTC+7", region: "Asia · East & Southeast" },
      { id: "mm", country: "Myanmar", code: "MM", offset: "UTC+6:30", region: "Asia · East & Southeast" },
      { id: "bn", country: "Brunei", code: "BN", offset: "UTC+8", region: "Asia · East & Southeast" },
    ],
  },
  {
    region: "Asia · West & Central",
    workspaces: [
      { id: "ae", country: "United Arab Emirates", code: "AE", offset: "UTC+4", region: "Asia · West & Central" },
      { id: "sa", country: "Saudi Arabia", code: "SA", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "qa", country: "Qatar", code: "QA", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "kw", country: "Kuwait", code: "KW", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "bh", country: "Bahrain", code: "BH", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "om", country: "Oman", code: "OM", offset: "UTC+4", region: "Asia · West & Central" },
      { id: "ye", country: "Yemen", code: "YE", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "iq", country: "Iraq", code: "IQ", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "ir", country: "Iran", code: "IR", offset: "UTC+3:30", region: "Asia · West & Central" },
      { id: "il", country: "Israel", code: "IL", offset: "UTC+2", region: "Asia · West & Central" },
      { id: "jo", country: "Jordan", code: "JO", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "lb", country: "Lebanon", code: "LB", offset: "UTC+2", region: "Asia · West & Central" },
      { id: "sy", country: "Syria", code: "SY", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "tr", country: "Türkiye", code: "TR", offset: "UTC+3", region: "Asia · West & Central" },
      { id: "kz", country: "Kazakhstan", code: "KZ", offset: "UTC+5", region: "Asia · West & Central" },
      { id: "uz", country: "Uzbekistan", code: "UZ", offset: "UTC+5", region: "Asia · West & Central" },
      { id: "tm", country: "Turkmenistan", code: "TM", offset: "UTC+5", region: "Asia · West & Central" },
      { id: "kg", country: "Kyrgyzstan", code: "KG", offset: "UTC+6", region: "Asia · West & Central" },
      { id: "tj", country: "Tajikistan", code: "TJ", offset: "UTC+5", region: "Asia · West & Central" },
      { id: "az", country: "Azerbaijan", code: "AZ", offset: "UTC+4", region: "Asia · West & Central" },
      { id: "am", country: "Armenia", code: "AM", offset: "UTC+4", region: "Asia · West & Central" },
      { id: "ge", country: "Georgia", code: "GE", offset: "UTC+4", region: "Asia · West & Central" },
    ],
  },
  {
    region: "Europe",
    workspaces: [
      { id: "gb", country: "United Kingdom", code: "GB", offset: "UTC+0", region: "Europe" },
      { id: "ie", country: "Ireland", code: "IE", offset: "UTC+0", region: "Europe" },
      { id: "de", country: "Germany", code: "DE", offset: "UTC+1", region: "Europe" },
      { id: "fr", country: "France", code: "FR", offset: "UTC+1", region: "Europe" },
      { id: "es", country: "Spain", code: "ES", offset: "UTC+1", region: "Europe" },
      { id: "it", country: "Italy", code: "IT", offset: "UTC+1", region: "Europe" },
      { id: "nl", country: "Netherlands", code: "NL", offset: "UTC+1", region: "Europe" },
      { id: "be", country: "Belgium", code: "BE", offset: "UTC+1", region: "Europe" },
      { id: "ch", country: "Switzerland", code: "CH", offset: "UTC+1", region: "Europe" },
      { id: "at", country: "Austria", code: "AT", offset: "UTC+1", region: "Europe" },
      { id: "pt", country: "Portugal", code: "PT", offset: "UTC+0", region: "Europe" },
      { id: "se", country: "Sweden", code: "SE", offset: "UTC+1", region: "Europe" },
      { id: "no", country: "Norway", code: "NO", offset: "UTC+1", region: "Europe" },
      { id: "dk", country: "Denmark", code: "DK", offset: "UTC+1", region: "Europe" },
      { id: "fi", country: "Finland", code: "FI", offset: "UTC+2", region: "Europe" },
      { id: "pl", country: "Poland", code: "PL", offset: "UTC+1", region: "Europe" },
      { id: "cz", country: "Czechia", code: "CZ", offset: "UTC+1", region: "Europe" },
      { id: "sk", country: "Slovakia", code: "SK", offset: "UTC+1", region: "Europe" },
      { id: "hu", country: "Hungary", code: "HU", offset: "UTC+1", region: "Europe" },
      { id: "ro", country: "Romania", code: "RO", offset: "UTC+2", region: "Europe" },
      { id: "bg", country: "Bulgaria", code: "BG", offset: "UTC+2", region: "Europe" },
      { id: "gr", country: "Greece", code: "GR", offset: "UTC+2", region: "Europe" },
      { id: "hr", country: "Croatia", code: "HR", offset: "UTC+1", region: "Europe" },
      { id: "rs", country: "Serbia", code: "RS", offset: "UTC+1", region: "Europe" },
      { id: "si", country: "Slovenia", code: "SI", offset: "UTC+1", region: "Europe" },
      { id: "ua", country: "Ukraine", code: "UA", offset: "UTC+2", region: "Europe" },
      { id: "ru", country: "Russia", code: "RU", offset: "UTC+3", region: "Europe" },
      { id: "by", country: "Belarus", code: "BY", offset: "UTC+3", region: "Europe" },
      { id: "lt", country: "Lithuania", code: "LT", offset: "UTC+2", region: "Europe" },
      { id: "lv", country: "Latvia", code: "LV", offset: "UTC+2", region: "Europe" },
      { id: "ee", country: "Estonia", code: "EE", offset: "UTC+2", region: "Europe" },
      { id: "is", country: "Iceland", code: "IS", offset: "UTC+0", region: "Europe" },
      { id: "lu", country: "Luxembourg", code: "LU", offset: "UTC+1", region: "Europe" },
    ],
  },
  {
    region: "Africa",
    workspaces: [
      { id: "ng", country: "Nigeria", code: "NG", offset: "UTC+1", region: "Africa" },
      { id: "eg", country: "Egypt", code: "EG", offset: "UTC+2", region: "Africa" },
      { id: "za", country: "South Africa", code: "ZA", offset: "UTC+2", region: "Africa" },
      { id: "ke", country: "Kenya", code: "KE", offset: "UTC+3", region: "Africa" },
      { id: "et", country: "Ethiopia", code: "ET", offset: "UTC+3", region: "Africa" },
      { id: "gh", country: "Ghana", code: "GH", offset: "UTC+0", region: "Africa" },
      { id: "ma", country: "Morocco", code: "MA", offset: "UTC+1", region: "Africa" },
      { id: "dz", country: "Algeria", code: "DZ", offset: "UTC+1", region: "Africa" },
      { id: "tn", country: "Tunisia", code: "TN", offset: "UTC+1", region: "Africa" },
      { id: "ly", country: "Libya", code: "LY", offset: "UTC+2", region: "Africa" },
      { id: "sd", country: "Sudan", code: "SD", offset: "UTC+2", region: "Africa" },
      { id: "tz", country: "Tanzania", code: "TZ", offset: "UTC+3", region: "Africa" },
      { id: "ug", country: "Uganda", code: "UG", offset: "UTC+3", region: "Africa" },
      { id: "rw", country: "Rwanda", code: "RW", offset: "UTC+2", region: "Africa" },
      { id: "sn", country: "Senegal", code: "SN", offset: "UTC+0", region: "Africa" },
      { id: "ci", country: "Côte d'Ivoire", code: "CI", offset: "UTC+0", region: "Africa" },
      { id: "cm", country: "Cameroon", code: "CM", offset: "UTC+1", region: "Africa" },
      { id: "ao", country: "Angola", code: "AO", offset: "UTC+1", region: "Africa" },
      { id: "mz", country: "Mozambique", code: "MZ", offset: "UTC+2", region: "Africa" },
      { id: "zm", country: "Zambia", code: "ZM", offset: "UTC+2", region: "Africa" },
      { id: "zw", country: "Zimbabwe", code: "ZW", offset: "UTC+2", region: "Africa" },
      { id: "bw", country: "Botswana", code: "BW", offset: "UTC+2", region: "Africa" },
      { id: "na", country: "Namibia", code: "NA", offset: "UTC+2", region: "Africa" },
      { id: "mg", country: "Madagascar", code: "MG", offset: "UTC+3", region: "Africa" },
      { id: "mu", country: "Mauritius", code: "MU", offset: "UTC+4", region: "Africa" },
    ],
  },
  {
    region: "Americas",
    workspaces: [
      { id: "us-east", country: "United States · East", code: "US", offset: "UTC−5", region: "Americas" },
      { id: "us-west", country: "United States · West", code: "US", offset: "UTC−8", region: "Americas" },
      { id: "ca", country: "Canada", code: "CA", offset: "UTC−5", region: "Americas" },
      { id: "mx", country: "Mexico", code: "MX", offset: "UTC−6", region: "Americas" },
      { id: "br", country: "Brazil", code: "BR", offset: "UTC−3", region: "Americas" },
      { id: "ar", country: "Argentina", code: "AR", offset: "UTC−3", region: "Americas" },
      { id: "cl", country: "Chile", code: "CL", offset: "UTC−4", region: "Americas" },
      { id: "co", country: "Colombia", code: "CO", offset: "UTC−5", region: "Americas" },
      { id: "pe", country: "Peru", code: "PE", offset: "UTC−5", region: "Americas" },
      { id: "ve", country: "Venezuela", code: "VE", offset: "UTC−4", region: "Americas" },
      { id: "ec", country: "Ecuador", code: "EC", offset: "UTC−5", region: "Americas" },
      { id: "bo", country: "Bolivia", code: "BO", offset: "UTC−4", region: "Americas" },
      { id: "py", country: "Paraguay", code: "PY", offset: "UTC−4", region: "Americas" },
      { id: "uy", country: "Uruguay", code: "UY", offset: "UTC−3", region: "Americas" },
      { id: "cu", country: "Cuba", code: "CU", offset: "UTC−5", region: "Americas" },
      { id: "do", country: "Dominican Republic", code: "DO", offset: "UTC−4", region: "Americas" },
      { id: "gt", country: "Guatemala", code: "GT", offset: "UTC−6", region: "Americas" },
      { id: "pa", country: "Panama", code: "PA", offset: "UTC−5", region: "Americas" },
      { id: "cr", country: "Costa Rica", code: "CR", offset: "UTC−6", region: "Americas" },
      { id: "jm", country: "Jamaica", code: "JM", offset: "UTC−5", region: "Americas" },
      { id: "tt", country: "Trinidad & Tobago", code: "TT", offset: "UTC−4", region: "Americas" },
    ],
  },
  {
    region: "Oceania",
    workspaces: [
      { id: "au", country: "Australia", code: "AU", offset: "UTC+10", region: "Oceania" },
      { id: "nz", country: "New Zealand", code: "NZ", offset: "UTC+12", region: "Oceania" },
      { id: "pg", country: "Papua New Guinea", code: "PG", offset: "UTC+10", region: "Oceania" },
      { id: "fj", country: "Fiji", code: "FJ", offset: "UTC+12", region: "Oceania" },
      { id: "sb", country: "Solomon Islands", code: "SB", offset: "UTC+11", region: "Oceania" },
      { id: "vu", country: "Vanuatu", code: "VU", offset: "UTC+11", region: "Oceania" },
      { id: "ws", country: "Samoa", code: "WS", offset: "UTC+13", region: "Oceania" },
      { id: "to", country: "Tonga", code: "TO", offset: "UTC+13", region: "Oceania" },
    ],
  },
];

export const ALL_WORKSPACES: Workspace[] = WORKSPACE_GROUPS.flatMap(
  (group) => group.workspaces,
);

export const DEFAULT_WORKSPACE_ID = "pk";

export function findWorkspace(id: string | null | undefined): Workspace {
  return (
    ALL_WORKSPACES.find((workspace) => workspace.id === id) ??
    ALL_WORKSPACES.find((workspace) => workspace.id === DEFAULT_WORKSPACE_ID) ??
    ALL_WORKSPACES[0]!
  );
}
