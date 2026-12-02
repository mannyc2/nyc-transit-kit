/**
 * Real MTA answers, cut down. Each says where it was captured, and most say
 * when. The MTA Open Data rows are SODA3 `query.json` answers, so they end with
 * the four system columns SODA3 adds to every row unless asked not to.
 *
 * @stability unstable
 * @since 0.4.0
 */

/**
 * MTA Open Data Catalog, https://data.ny.gov/d/f462-ka72. The second row is a
 * planned dataset with no URL yet. SODA3, captured 2026-11-01.
 */
export const mtaOpenDataCatalogRows = [
  {
    open_dataset_id: "kir5-i9xt",
    dataset_title: "MTA Subway Rolling Stock",
    type: "dataset",
    agency: "New York City Transit",
    posting_frequency: "Monthly",
    description: "An inventory of active and retired NYCT subway rolling stock.",
    status: "PUBLISHED",
    dataset_created_at: "2025-12-17T19:46:28.000",
    plan_submission_date: "COMPLETE",
    nys_url: {
      url: "https://data.ny.gov/d/kir5-i9xt"
    },
    ":id": "row-zu92.2nrt~bcsc",
    ":version": "rv-84gd-kzv9_37zf",
    ":created_at": "2026-11-01T04:31:43.985Z",
    ":updated_at": "2026-11-01T04:31:43.985Z"
  },
  {
    open_dataset_id: "11",
    dataset_title: "MTA Subway Station Depth",
    status: "Planned",
    plan_submission_date: "Q4 2026",
    ":id": "row-idwc_97g9~yizm",
    ":version": "rv-x6n7_cw89-h39v",
    ":created_at": "2026-11-01T04:31:43.985Z",
    ":updated_at": "2026-11-01T04:31:43.985Z"
  }
] as const

/** https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fnyct_ene.json */
export const elevatorOutageRows = [
  {
    station: "Queensboro Plaza",
    borough: "",
    trainno: "N/W/7",
    equipment: "EL478",
    equipmenttype: "EL",
    serving: "Street to mezzanine",
    ADA: "Y",
    outagedate: "11/27/2026 10:00:00 PM",
    estimatedreturntoservice: "11/28/2026 06:00:00 AM",
    reason: "Inspection",
    isupcomingoutage: "Y",
    ismaintenanceoutage: "N"
  },
  {
    station: "Queensboro Plaza",
    borough: "",
    trainno: "N/W/7",
    equipment: "EL478",
    equipmenttype: "EL",
    serving: "Street to mezzanine",
    ADA: "Y",
    outagedate: "10/29/2026 10:00:00 PM",
    estimatedreturntoservice: "10/30/2026 06:00:00 AM",
    reason: "Maintenance",
    isupcomingoutage: "Y",
    ismaintenanceoutage: "N"
  }
] as const

/** https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fnyct_ene_equipments.json */
export const elevatorEquipmentRows = [
  {
    station: "125 St",
    borough: "",
    trainno: "1",
    equipmentno: "ES103",
    equipmenttype: "ES",
    serving: "125 St & Broadway (SE corner) to mezzanine",
    ADA: "N",
    isactive: "Y",
    nonNYCT: "N",
    shortdescription: "Street to mezzanine",
    linesservedbyelevator: "1",
    elevatorsgtfsstopid: "116",
    elevatormrn: "306",
    stationcomplexid: "306",
    nextadanorth: "",
    nextadasouth: "",
    redundant: 0,
    busconnections: "",
    alternativeroute: ""
  }
] as const

const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

/**
 * Staten Island Railway trip updates, nyct%2Fgtfs-si: the header and first three
 * entities (two trip updates and a vehicle), re-encoded.
 */
export const statenIslandRailwayFeed = bytes(
  "CiEKAzEuMBiAsILXBso+EwoDMS4wEgwKAlNJEgYQkMyC1wYScAoIMDAwMDAxU0kaZAo/Cg4wNDY1MDBfU0kuTjI4UhIIMDc6NDY6NDQaCDIwMjYxMDI3KgJTU8o+FAoQMVNTIDA3NDUgVE5WL1NURxABEiESBhDqwILXBhoGEOrAgtcGIgRTMzFOOAfKPgYKATkSATkSXQoIMDAwMDAyU0kiUQo/Cg4wNDY1MDBfU0kuTjI4UhIIMDc6NDY6NDQaCDIwMjYxMDI3KgJTU8o+FAoQMVNTIDA3NDUgVE5WL1NURxABGAsgASimqYLXBjoEUzIyThKWAQoIMDAwMDAzU0kaiQEKPwoOMDQ4MDAwX1NJLk4yOFISCDA4OjAwOjQzGggyMDI2MTAyNyoCU1PKPhQKEDFTUyAwODAwIFROVi9TVEcQARIjEgYQtrCC1wYaBhC2sILXBiIEUzIyTjgHyj4ICgIwMRICMDESIRIGEOrAgtcGGgYQ6sCC1wYiBFMzMU44B8o+BgoBNhIBNg=="
)

/** LIRR alerts, camsys%2Flirr-alerts: the header and first alert, re-encoded. */
export const lirrAlertsFeed = bytes(
  "ChUKAzIuMBAAGKKegtcGyj4FCgMxLjASoAMKE2xtbTphbGVydDoyNzM2NDk6MjQqiAMKDAjch4LXBhDwnoLXBioTCgJMSRIBNso+CQoHTEk6NjoyNCojCgJMSSIdCgxHTzIwMl8yNl84MTIaCjIwMjYtMTAtMjcqATZSnwIKfgp4VGhlIDY6MzlhbSB0cmFpbiBmcm9tIFBlbm4gU3RhdGlvbiB0byBMb25nIEJlYWNoIGlzIG9wZXJhdGluZyAxMC0xNSBtaW51dGVzIGxhdGUgZHVlIHRvIHNpZ25hbCB0cm91YmxlIHdlc3Qgb2YgV29vZHNpZGUuEgJlbgqcAQqQATxwPlRoZSA8c3Ryb25nPjY6MzlhbSB0cmFpbiBmcm9tIFBlbm4gU3RhdGlvbiB0byBMb25nIEJlYWNoPC9zdHJvbmc+IGlzIG9wZXJhdGluZyAxMC0xNSBtaW51dGVzIGxhdGUgZHVlIHRvIHNpZ25hbCB0cm91YmxlIHdlc3Qgb2YgV29vZHNpZGUuPC9wPhIHZW4taHRtbMo+Gwjch4LXBhDch4LXBhoLU29tZSBEZWxheXM4AA=="
)

/**
 * A GTFS-realtime path with no feed behind it, nyct%2Fgtfs-missing: HTTP 200 with
 * `content-type: application/xml`, captured 2026-11-01. S3's error passes as a success.
 */
export const mtaFeedNoSuchKey =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message><Key>nyct/gtfs-missing</Key><RequestId>AYP5K862HRD1J2DQ</RequestId><HostId>eRB436e4EXuxOlkq9iWclgkby0K0fvdYztdKhR8deywYdvK2Y4TbX76EU/FBXD0CPYjBzB3m8lDiDADhqvlJWcpEEtIr0HbR</HostId></Error>'

/** MTA's API gateway on a route it does not serve: HTTP 403, captured 2026-11-01. */
export const mtaGatewayForbidden = { message: "Forbidden" } as const

/** A key the GTFS static bucket does not have, gtfs_missing.zip: HTTP 403, captured 2026-11-01. */
export const gtfsStaticAccessDenied =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message><RequestId>AYP29MH7J3CKS2DY</RequestId><HostId>TvDjcAUSARHNKYgwe7uDe1LpKCECLyXDEmzbrMVqcbt0jtuomCaVKjtVBKbeiHDU5DdFxjIUF7c=</HostId></Error>'

/** Headers of `HEAD gtfs_si.zip`, captured 2026-11-01. */
export const gtfsStaticHeadHeaders = {
  "content-type": "application/zip",
  "content-length": "6406562",
  "last-modified": "Fri, 16 Oct 2026 15:14:44 GMT",
  etag: '"0f957f2ae9e9e0001e8d33d2a5c2149c"'
} as const

/** The first 64 bytes of gtfs_si.zip, the answer to `Range: bytes=0-63`, captured 2026-11-01. */
export const gtfsStaticZipStart = bytes(
  "UEsDBBQAAAAIAAAAIQDvqqe6fwAAAKUAAAAKAAAAYWdlbmN5LnR4dDzLsQrCQAyA4V3wHfIAobe7lc463dKphA=="
)

/** Bus Time vehicle monitoring without a key: HTTP 401, captured 2026-11-01. */
export const busTimeKeyRequired = {
  Siri: {
    ServiceDelivery: {
      ResponseTimestamp: "2026-11-01T12:33:36.214-05:00",
      VehicleMonitoringDelivery: [
        {
          ResponseTimestamp: "2026-11-01T12:33:36.214-05:00",
          ErrorCondition: {
            OtherError: { ErrorText: "API key required." },
            Description: "API key required."
          }
        }
      ]
    }
  }
} as const

/** Headers of `HEAD gtfslirr.zip`, captured 2026-12-02. */
export const lirrHeadHeaders = {
  "content-type": "application/zip",
  "content-length": "1691804",
  "accept-ranges": "bytes",
  "last-modified": "Mon, 30 Nov 2026 13:16:42 GMT",
  etag: '"e5adf117454372ebb879334cabc861cd"'
} as const

/**
 * gtfslirr.zip cut down to agency.txt, calendar_dates.txt, feed_info.txt and
 * routes.txt: their local entries as the MTA wrote them, deflated, and a
 * central directory rebuilt for the four. Captured 2026-12-02.
 */
export const lirrZip = bytes(
  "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"
)

/**
 * The static bucket's answer to `Range` with an `If-Match` that does not
 * hold, because the zip changed: HTTP 412, captured 2026-12-02 on gtfslirr.zip.
 */
export const gtfsStaticPreconditionFailed =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>PreconditionFailed</Code><Message>At least one of the pre-conditions you specified did not hold</Message><Condition>If-Match</Condition><RequestId>ZWYG1GHAKY02CG33</RequestId><HostId>PZuC7r0RWdkMF6v4iB7vkhDtwz5xMnSZRk3AnnMBGuxYdeHXI/WhNRDxQxV03L6Q21JoEDnowZN4CP093chlHMfHqXRBW640</HostId></Error>'

/**
 * The static bucket's answer to `Range: bytes=1691804-` with an `If-Match`
 * that holds, on the 1,691,804-byte gtfslirr.zip: HTTP 416, captured 2026-12-02.
 * A 412 wins over a 416, so a 416 under `If-Match` means the start held is the whole zip.
 */
export const gtfsStaticInvalidRange =
  '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>InvalidRange</Code><Message>The requested range is not satisfiable</Message><RangeRequested>bytes=1691804-</RangeRequested><ActualObjectSize>1691804</ActualObjectSize><RequestId>ZWYRVZ1ATC3ZQV9E</RequestId><HostId>c2nZrlsS4KWNdlRHKVoNjxQAKMOsDmbfKchSa9cmJ60Dw2gX/nwgjSov35weNH2sOGlr0gzu6ooxJe3RT1X3e72RagZc9Dd8</HostId></Error>'
