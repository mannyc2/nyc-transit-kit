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
 * entities (two trip updates and a vehicle), re-encoded with gtfs-realtime-bindings.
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
