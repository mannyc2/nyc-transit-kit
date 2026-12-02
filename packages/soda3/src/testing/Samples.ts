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
