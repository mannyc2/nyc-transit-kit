/**
 * Real NYC DOT answers from NYC Open Data, cut down to a few rows. Each says
 * where and when it was captured. The rows are SODA3 `query.json` answers, so
 * they end with the four system columns SODA3 adds to every row unless asked
 * not to.
 *
 * @stability unstable
 * @since 0.4.0
 */

/** DOT Traffic Speeds, https://data.cityofnewyork.us/d/i4gi-tjb9. SODA3, captured 2026-11-01. */
export const trafficSpeedRows = [
  {
    id: "385",
    speed: "58.4",
    travel_time: "24",
    status: "0",
    data_as_of: "2026-10-26T22:48:03.000",
    link_id: "4616208",
    link_points: "40.6077805,-74.14091 40.60826,-74.132101",
    encoded_poly_line: "sezvFtsocM_Bav@",
    encoded_poly_line_lvls: "BB",
    owner: "NYC_DOT_LIC",
    transcom_id: "4616208",
    borough: "Staten Island",
    link_name: "SIE W BRADLEY AVENUE - WOOLEY AVENUE",
    ":id": "row-zq34_d2e8.ai9w",
    ":version": "rv-djzp_f3v7.p5p4",
    ":created_at": "2026-10-27T02:53:47.095Z",
    ":updated_at": "2026-10-27T02:53:47.095Z"
  },
  {
    id: "385",
    speed: "57.78",
    travel_time: "24",
    status: "0",
    data_as_of: "2026-10-26T22:58:04.000",
    link_id: "4616208",
    link_points: "40.6077805,-74.14091 40.60826,-74.132101",
    encoded_poly_line: "sezvFtsocM_Bav@",
    encoded_poly_line_lvls: "BB",
    owner: "NYC_DOT_LIC",
    transcom_id: "4616208",
    borough: "Staten Island",
    link_name: "SIE W BRADLEY AVENUE - WOOLEY AVENUE",
    ":id": "row-8c85.dkru~t6rh",
    ":version": "rv-4wkd.cesa-pqvz",
    ":created_at": "2026-10-27T09:23:36.742Z",
    ":updated_at": "2026-10-27T09:23:36.742Z"
  }
] as const

/** Bus Lanes - Local Streets, https://data.cityofnewyork.us/d/ycrg-ses3. SODA3, captured 2026-11-01. */
export const busLaneRows = [
  {
    the_geom: {
      type: "MultiLineString",
      coordinates: [
        [
          [-73.91823255904289, 40.77147885672931],
          [-73.91725912479616, 40.77077252718062]
        ]
      ]
    },
    street: "HOYT AVENUE NORTH",
    bltrafdir: "A",
    segmentid: "0111705",
    streetwidt: "0.0",
    boro: "QNS",
    facility: "Hoyt Avenue North",
    direction: "WB",
    hours: "24 Hours",
    days: "7 Days/Week",
    days_code: "7.0",
    lane_width: "Single",
    lane_type: "Curbside",
    lane_type2: "Enhanced Bus Stop",
    lane_color: "No",
    year1: "2020",
    year2: "0",
    year3: "0",
    chron_id_1: "QNS2020",
    shape_leng: "372.722579645",
    shape_le_1: {
      type: "MultiLineString",
      coordinates: [
        [
          [1006898.2315856367, 220357.9087844193],
          [1007168.0997984558, 220100.82267221808]
        ]
      ]
    },
    ":id": "row-vdsx~nrfy_n55f",
    ":version": "rv-bydj-akf8-6gq4",
    ":created_at": "2026-04-06T15:44:01.865Z",
    ":updated_at": "2026-04-06T15:44:01.865Z"
  }
] as const

/**
 * Traffic Volume Counts, https://data.cityofnewyork.us/d/btm5-ppia. The second
 * row has no PM counts. SODA3, captured 2026-11-01.
 */
export const trafficVolumeRows = [
  {
    id: "313",
    segmentid: "29025",
    roadway_name: "UNION ST",
    from: "7 AVE",
    to: "8 AVE",
    direction: "EB",
    date: "2012-01-13T00:00:00.000",
    _12_00_1_00_am: "82",
    _1_00_2_00am: "46",
    _2_00_3_00am: "45",
    _3_00_4_00am: "26",
    _4_00_5_00am: "37",
    _5_00_6_00am: "73",
    _6_00_7_00am: "164",
    _7_00_8_00am: "201",
    _8_00_9_00am: "256",
    _9_00_10_00am: "134",
    _10_00_11_00am: "233",
    _11_00_12_00pm: "47",
    _12_00_1_00pm: "238",
    _1_00_2_00pm: "97",
    _2_00_3_00pm: "0",
    _3_00_4_00pm: "0",
    _4_00_5_00pm: "0",
    _5_00_6_00pm: "0",
    _6_00_7_00pm: "0",
    _7_00_8_00pm: "0",
    _8_00_9_00pm: "0",
    _9_00_10_00pm: "0",
    _10_00_11_00pm: "0",
    _11_00_12_00am: "0",
    ":id": "row-tbtv-n5nb.5km5",
    ":version": "rv-q93u-aikn-dvne",
    ":created_at": "2022-05-26T19:59:59.442Z",
    ":updated_at": "2022-05-26T19:59:59.442Z"
  },
  {
    id: "48",
    segmentid: "15741",
    roadway_name: "BAY ST",
    from: "CLINTON ST",
    to: "BALTIC ST",
    direction: "NB",
    date: "2012-01-14T00:00:00.000",
    _12_00_1_00_am: "113",
    _1_00_2_00am: "96",
    _2_00_3_00am: "62",
    _3_00_4_00am: "51",
    _4_00_5_00am: "66",
    _5_00_6_00am: "57",
    _6_00_7_00am: "77",
    _7_00_8_00am: "138",
    _8_00_9_00am: "183",
    _9_00_10_00am: "293",
    _10_00_11_00am: "0",
    _11_00_12_00pm: "0",
    ":id": "row-ni4v_x2qf.yd87",
    ":version": "rv-qhiz-mgrp-pv4y",
    ":created_at": "2022-05-26T19:59:59.442Z",
    ":updated_at": "2022-05-26T19:59:59.442Z"
  }
] as const

/**
 * SODA3 `count(*) AS count` of the Traffic Speeds rows in Queens, captured
 * 2026-11-01. The count is text, like every number in Socrata rows.
 */
export const trafficSpeedQueensCount = [{ count: "33539349" }] as const

/** SODA3 `count(*) AS count` of every Traffic Speeds row, captured 2026-11-01. */
export const trafficSpeedCount = [{ count: "113269686" }] as const

/**
 * SODA3 `export.csv` of the two `trafficSpeedRows`, captured 2026-11-01. The
 * header row holds display names and timestamps are written for people. Asked
 * for `Range: bytes=0-63`, SODA3 sent this whole file with a 200.
 */
export const trafficSpeedCsv =
  '"ID","SPEED","TRAVEL_TIME","STATUS","DATA_AS_OF","LINK_ID","LINK_POINTS","ENCODED_POLY_LINE","ENCODED_POLY_LINE_LVLS","OWNER","TRANSCOM_ID","BOROUGH","LINK_NAME"\n"385","58.4","24","0","2026 Oct 26 10:48:03 PM","4616208","40.6077805,-74.14091 40.60826,-74.132101","sezvFtsocM_Bav@","BB","NYC_DOT_LIC","4616208","Staten Island","SIE W BRADLEY AVENUE - WOOLEY AVENUE"\n"385","57.78","24","0","2026 Oct 26 10:58:04 PM","4616208","40.6077805,-74.14091 40.60826,-74.132101","sezvFtsocM_Bav@","BB","NYC_DOT_LIC","4616208","Staten Island","SIE W BRADLEY AVENUE - WOOLEY AVENUE"\n'
