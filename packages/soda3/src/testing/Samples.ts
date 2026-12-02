/**
 * Real SODA3 and Socrata Discovery answers, cut down. Each says what was asked,
 * and most say when it was captured.
 *
 * @stability unstable
 * @since 0.4.0
 */

/** Discovery API search for i4gi-tjb9 on data.cityofnewyork.us. */
export const catalogSearchResponse = {
  results: [
    {
      resource: {
        name: "DOT Traffic Speeds",
        id: "i4gi-tjb9",
        resource_name: null,
        parent_fxf: [],
        description: "",
        attribution: null,
        attribution_link: null,
        contact_email: null,
        type: "dataset",
        updatedAt: "2026-10-27T11:30:15.000Z",
        createdAt: "2017-04-17T18:31:04.000Z",
        metadata_updated_at: "2026-03-23T14:35:10.000Z",
        data_updated_at: "2026-10-27T11:30:15.000Z",
        page_views: {
          page_views_last_week: 758,
          page_views_last_month: 3189,
          page_views_total: 49189,
          page_views_last_week_log: 9.567956075415466,
          page_views_last_month_log: 11.639340708652233,
          page_views_total_log: 15.58607743461069
        },
        columns_name: [
          "ID",
          "BOROUGH",
          "TRANSCOM_ID",
          "LINK_NAME",
          "SPEED",
          "DATA_AS_OF",
          "ENCODED_POLY_LINE_LVLS",
          "STATUS",
          "ENCODED_POLY_LINE",
          "TRAVEL_TIME",
          "LINK_ID",
          "OWNER",
          "LINK_POINTS"
        ],
        columns_field_name: [
          "id",
          "borough",
          "transcom_id",
          "link_name",
          "speed",
          "data_as_of",
          "encoded_poly_line_lvls",
          "status",
          "encoded_poly_line",
          "travel_time",
          "link_id",
          "owner",
          "link_points"
        ],
        columns_datatype: [
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Calendar date",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text"
        ],
        columns_description: ["", "", "", "", "", "", "", "", "", "", "", "", ""],
        columns_format: [{}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}],
        download_count: 10268,
        provenance: "official",
        lens_view_type: "tabular",
        lens_display_type: "table",
        locked: false,
        backend: "nbe",
        blob_mime_type: null,
        hide_from_data_json: false,
        publication_date: "2017-04-27T18:05:28.000Z"
      },
      classification: {
        categories: [],
        tags: [],
        domain_category: "Transportation",
        domain_tags: [],
        domain_metadata: [
          {
            key: "Update_Automation",
            value: "Yes"
          },
          {
            key: "Update_Date-Made-Public",
            value: "7/13/2017"
          },
          {
            key: "Update_Update-Frequency",
            value: "Daily"
          },
          {
            key: "Update_Data-Change-Frequency",
            value: "Several times per minute each day"
          },
          {
            key: "Dataset-Information_Agency",
            value: "Department of Transportation (DOT)"
          }
        ]
      },
      metadata: {
        domain: "data.cityofnewyork.us"
      },
      permalink: "https://data.cityofnewyork.us/d/i4gi-tjb9",
      link: "https://data.cityofnewyork.us/Transportation/DOT-Traffic-Speeds/i4gi-tjb9",
      owner: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      },
      creator: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      }
    }
  ],
  resultSetSize: 1,
  timings: {
    serviceMillis: 26,
    searchMillis: [15, 4]
  },
  warnings: []
} as const

/** SODA3 query without an app token: HTTP 403. */
export const authenticationRequired = {
  code: "authentication_required",
  error: true,
  message: "This request must be authenticated or have an application token"
} as const

/** SODA3 query with an app token Socrata does not know: HTTP 403, captured 2026-11-01. */
export const invalidAppToken = {
  code: "permission_denied",
  error: true,
  message: "Invalid app_token specified"
} as const

/** SODA3 query naming a column the dataset lacks: HTTP 400, captured 2026-11-01. */
export const noSuchColumn = {
  code: "soql.analyzer.typechecker.no-such-column",
  error: true,
  message: "No such column `no_such_column'",
  status: 400,
  data: {
    name: "no_such_column"
  },
  source: {
    position: {
      column: 16,
      row: 1,
      text: "SELECT * WHERE `no_such_column` = 'x' LIMIT 1"
    },
    type: "anonymous"
  }
} as const

/** SODA3 `export.json` or `export.geojson`: HTTP 406 on every dataset tried, captured 2026-11-01. */
export const exportTypeUnavailable = {
  code: "unacceptable_response_type",
  error: true,
  message: "Requested type is not available"
} as const

/** SODA3 query with `page` and `orderingSpecifier: "discard"`: HTTP 400, captured 2026-11-01. */
export const discardWithPaging = {
  code: "invalid_request",
  error: true,
  message: "Cannot discard ordering and use paging"
} as const

/** Discovery search on an unknown domain: HTTP 404. */
export const discoveryDomainNotFound = { error: "Domain not found: not-a-domain.example" } as const

/** Discovery search for an id the domain does not have (zzzz-zzzz): HTTP 200, captured 2026-11-01. */
export const discoveryNoResults = {
  results: [],
  resultSetSize: 0,
  timings: { serviceMillis: 24, searchMillis: [16, 2] },
  warnings: []
} as const

/**
 * Discovery search for three ids on data.cityofnewyork.us, `ids=i4gi-tjb9&ids=ycrg-ses3&ids=zzzz-zzzz`,
 * captured 2026-12-02. Each id is its own `ids` parameter; the unknown `zzzz-zzzz` is left out, not
 * an error. Without `limit`, Discovery returned at most 100 results.
 */
export const catalogMultiIdResponse = {
  results: [
    {
      resource: {
        name: "DOT Traffic Speeds",
        id: "i4gi-tjb9",
        resource_name: null,
        parent_fxf: [],
        description: "",
        attribution: null,
        attribution_link: null,
        contact_email: null,
        type: "dataset",
        updatedAt: "2026-12-02T04:07:11.000Z",
        createdAt: "2017-04-17T18:31:04.000Z",
        metadata_updated_at: "2026-03-23T14:35:10.000Z",
        data_updated_at: "2026-12-02T04:07:11.000Z",
        page_views: {
          page_views_last_week: 1603,
          page_views_last_month: 4171,
          page_views_total: 54022,
          page_views_last_week_log: 10.647458426454921,
          page_views_last_month_log: 12.026523442519766,
          page_views_total_log: 15.721286137222082
        },
        columns_name: [
          "STATUS",
          "OWNER",
          "DATA_AS_OF",
          "LINK_NAME",
          "ID",
          "BOROUGH",
          "LINK_ID",
          "TRAVEL_TIME",
          "ENCODED_POLY_LINE",
          "TRANSCOM_ID",
          "ENCODED_POLY_LINE_LVLS",
          "LINK_POINTS",
          "SPEED"
        ],
        columns_field_name: [
          "status",
          "owner",
          "data_as_of",
          "link_name",
          "id",
          "borough",
          "link_id",
          "travel_time",
          "encoded_poly_line",
          "transcom_id",
          "encoded_poly_line_lvls",
          "link_points",
          "speed"
        ],
        columns_datatype: [
          "Text",
          "Text",
          "Calendar date",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text"
        ],
        columns_description: ["", "", "", "", "", "", "", "", "", "", "", "", ""],
        columns_format: [{}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}],
        download_count: 10440,
        provenance: "official",
        lens_view_type: "tabular",
        lens_display_type: "table",
        locked: false,
        backend: "nbe",
        blob_mime_type: null,
        hide_from_data_json: false,
        publication_date: "2017-04-27T18:05:28.000Z"
      },
      classification: {
        categories: [],
        tags: [],
        domain_category: "Transportation",
        domain_tags: [],
        domain_metadata: [
          {
            key: "Update_Automation",
            value: "Yes"
          },
          {
            key: "Update_Date-Made-Public",
            value: "7/13/2017"
          },
          {
            key: "Update_Update-Frequency",
            value: "Daily"
          },
          {
            key: "Update_Data-Change-Frequency",
            value: "Several times per minute each day"
          },
          {
            key: "Dataset-Information_Agency",
            value: "Department of Transportation (DOT)"
          }
        ]
      },
      metadata: {
        domain: "data.cityofnewyork.us"
      },
      permalink: "https://data.cityofnewyork.us/d/i4gi-tjb9",
      link: "https://data.cityofnewyork.us/Transportation/DOT-Traffic-Speeds/i4gi-tjb9",
      owner: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      },
      creator: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      }
    },
    {
      resource: {
        name: "Bus Lanes - Local Streets",
        id: "ycrg-ses3",
        resource_name: null,
        parent_fxf: [],
        description:
          'Bus lanes are travel lanes that are restricted to buses during certain hours of the day. All bus lanes have signs posted along the route with specific regulations; lanes marked "Bus Only" and /or painted red. Bus lanes help to keep buses from getting stuck in traffic, generally making travel for bus riders faster and reliable and improving the overall traffic flow of a corridor. Each record represents a segment of a bus lane based on the LION geographic base file of NYC streets. User may use the SegmentID field in this dataset to join with the LION data for more information.',
        attribution: "Department of Transportation (DOT)",
        attribution_link: null,
        contact_email: null,
        type: "dataset",
        updatedAt: "2026-04-06T15:44:03.000Z",
        createdAt: "2020-12-04T21:06:13.000Z",
        metadata_updated_at: "2026-04-06T15:44:00.000Z",
        data_updated_at: "2026-04-06T15:44:03.000Z",
        page_views: {
          page_views_last_week: 219,
          page_views_last_month: 788,
          page_views_total: 13299,
          page_views_last_week_log: 7.781359713524661,
          page_views_last_month_log: 9.623881490013458,
          page_views_total_log: 13.699138625275916
        },
        columns_name: [
          "Hours",
          "Year3",
          "SBS_Route1",
          "Facility",
          "Boro",
          "Lane_Type1",
          "Direction",
          "Shape_Le_1",
          "TrafDir",
          "Lane_Color",
          "Open_dates",
          "Mid_Block",
          "Lane_width",
          "Chron_ID_1",
          "Street",
          "StreetWidt",
          "Days",
          "Year1",
          "the_geom",
          "SegmentID",
          "SBS_Route2",
          "RW_TYPE",
          "Year2",
          "Days_Code",
          "Shape_Leng",
          "SBS_Route3",
          "Last_Updat",
          "Lane_Descr",
          "Lane_Type"
        ],
        columns_field_name: [
          "hours",
          "year3",
          "sbs_route1",
          "facility",
          "boro",
          "lane_type1",
          "direction",
          "shape_le_1",
          "bltrafdir",
          "lane_color",
          "open_dates",
          "mid_block",
          "lane_width",
          "chron_id_1",
          "street",
          "streetwidt",
          "days",
          "year1",
          "the_geom",
          "segmentid",
          "sbs_route2",
          "rw_type",
          "year2",
          "days_code",
          "shape_leng",
          "sbs_route3",
          "last_updat",
          "lane_type2",
          "lane_type"
        ],
        columns_datatype: [
          "Text",
          "Number",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "MultiLine",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Text",
          "Number",
          "Text",
          "Number",
          "MultiLine",
          "Text",
          "Text",
          "Text",
          "Number",
          "Number",
          "Number",
          "Text",
          "Text",
          "Text",
          "Text"
        ],
        columns_description: [
          "The hours the bus lanes are in effect",
          "The second time the bus lane design or hours were modified",
          "Select Bus Service (SBS) route(s) using bus lane",
          "Street name of bus lane with travel direction of lane",
          "The borough of the bus lane",
          "The type of bus lane.",
          "Direction of travel of the street\n",
          "Length of the line segment in feet",
          "Bus Lane Traffic Direction. Code indicating the flow of bus traffic in bus lane relative to the street segment's directionality.",
          "Color of bus lanes",
          "Year bus lane opened",
          "Indicates whether the lane begins or ends before or after the intersection \n",
          "Single or dual bus lanes",
          "Borough and opening year of bus lane",
          "Street of the bus lane",
          "Approximate width, in feet, of the paved area of the street",
          "The days the bus lanes are in effect",
          "The year the bus lanes went into effect",
          "",
          "Segment ID: A seven digit number (right justified, zero filled) that identifies each segment of a street or a non-street feature represented in the LION file.",
          "Select Bus Service (SBS) route(s) using bus lane",
          "Roadway type (example: street, highway, bridge, tunnel, alley, etc.)",
          "The first time the bus lane design or hours were modified",
          "Number of days per week bus lane is in effect.",
          "Length of the line segment in feet",
          "Select Bus Service (SBS) route(s) using bus lane",
          "Date feature was updated in database",
          "A secondary description on the type of bus lane.",
          "A description on the type of bus lane."
        ],
        columns_format: [
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {
            noCommas: "true"
          },
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {},
          {}
        ],
        download_count: 4041,
        provenance: "official",
        lens_view_type: "tabular",
        lens_display_type: "table",
        locked: false,
        backend: "nbe",
        blob_mime_type: null,
        hide_from_data_json: false,
        publication_date: "2025-09-16T18:23:42.000Z"
      },
      classification: {
        categories: [],
        tags: [],
        domain_category: "Transportation",
        domain_tags: ["bus", "lanes", "mta"],
        domain_metadata: [
          {
            key: "Update_Automation",
            value: "No"
          },
          {
            key: "Update_Date-Made-Public",
            value: "12/7/2020"
          },
          {
            key: "Update_Update-Frequency",
            value: "Annually"
          },
          {
            key: "Dataset-Information_Agency",
            value: "Department of Transportation (DOT)"
          }
        ]
      },
      metadata: {
        domain: "data.cityofnewyork.us"
      },
      permalink: "https://data.cityofnewyork.us/d/ycrg-ses3",
      link: "https://data.cityofnewyork.us/Transportation/Bus-Lanes-Local-Streets/ycrg-ses3",
      owner: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      },
      creator: {
        id: "5fuc-pqz2",
        user_type: "interactive",
        display_name: "NYC OpenData"
      }
    }
  ],
  resultSetSize: 2,
  timings: {
    serviceMillis: 23,
    searchMillis: [15, 3]
  },
  warnings: []
} as const
