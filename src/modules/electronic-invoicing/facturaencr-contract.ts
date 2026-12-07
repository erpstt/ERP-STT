// Structural constraints derived from the public Facturaencr OpenAPI v2 contract.
export const contract = {
  "EmissionCommon": {
    "type": "object",
    "required": [
      "condicionVenta"
    ],
    "properties": {
      "certificateId": {
        "type": "string",
        "pattern": "^[0-9a-fA-F]{24}$"
      },
      "emisorLegalId": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{9,12}$"
      },
      "environment": {
        "type": "string",
        "enum": [
          "sandbox",
          "production"
        ]
      },
      "codigoActividad": {
        "type": "string",
        "minLength": 6,
        "maxLength": 6,
        "pattern": "^[0-9]+(\\.[0-9]+)?$"
      },
      "codigoActividadReceptor": {
        "type": "string",
        "minLength": 6,
        "maxLength": 6,
        "pattern": "^[0-9]+(\\.[0-9]+)?$"
      },
      "clave": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "claveIntegrador": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "branchCode": {
        "type": "string",
        "pattern": "^\\d{3}$"
      },
      "terminalCode": {
        "type": "string",
        "pattern": "^\\d{5}$"
      },
      "consecutivoNumero": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{10}$"
      },
      "codigoSeguridad": {
        "type": "string",
        "pattern": "^\\d{8}$"
      },
      "fechaEmision": {
        "type": "string",
        "format": "date-time"
      },
      "situacion": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3"
        ],
        "default": "1"
      },
      "condicionVenta": {
        "type": "string"
      },
      "condicionVentaOtros": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "plazoCredito": {
        "type": "string",
        "maxLength": 10
      },
      "medioPago": {
        "$ref": "#/components/schemas/MedioPagoArray"
      },
      "currency": {
        "type": "string",
        "minLength": 3,
        "maxLength": 3,
        "default": "CRC"
      },
      "exchangeRate": {
        "type": "number",
        "minimum": 0
      },
      "otrosCargos": {
        "type": "array",
        "maxItems": 15,
        "items": {
          "$ref": "#/components/schemas/OtrosCargos"
        }
      },
      "observaciones": {
        "type": "string",
        "maxLength": 500
      },
      "sustituye": {
        "type": "string"
      },
      "cajero": {
        "type": "string",
        "maxLength": 100
      },
      "vendedor": {
        "type": "string",
        "maxLength": 100
      },
      "sucursal": {
        "type": "object",
        "properties": {
          "nombreComercial": {
            "type": "string",
            "minLength": 3,
            "maxLength": 80
          },
          "ubicacion": {
            "$ref": "#/components/schemas/EmisorSucursalUbicacion"
          }
        }
      },
      "pdfBase64": {
        "type": "string"
      },
      "plantillaPdf": {
        "type": "string",
        "enum": [
          "estandar",
          "clasica",
          "minimalista",
          "compacta",
          "elegante",
          "tecnica"
        ]
      }
    }
  },
  "MedioPagoArray": {
    "type": "array",
    "minItems": 1,
    "maxItems": 4,
    "items": {
      "oneOf": [
        {
          "type": "string",
          "enum": [
            "01",
            "02",
            "03",
            "04",
            "05",
            "06",
            "07",
            "99"
          ]
        },
        {
          "type": "object",
          "required": [
            "tipo"
          ],
          "properties": {
            "tipo": {
              "type": "string",
              "enum": [
                "01",
                "02",
                "03",
                "04",
                "05",
                "06",
                "07",
                "99"
              ]
            },
            "monto": {
              "type": "number"
            },
            "otros": {
              "type": "string",
              "minLength": 3,
              "maxLength": 100
            }
          }
        }
      ]
    }
  },
  "OtrosCargos": {
    "type": "object",
    "required": [
      "tipoDocumento",
      "detalle",
      "montoCargo"
    ],
    "properties": {
      "tipoDocumento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "99"
        ]
      },
      "tipoDocumentoOtros": {
        "type": "string"
      },
      "tipoIdentidadTercero": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06"
        ]
      },
      "numeroIdentidadTercero": {
        "type": "string",
        "maxLength": 20
      },
      "nombreTercero": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "detalle": {
        "type": "string",
        "maxLength": 160
      },
      "porcentaje": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "montoCargo": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "EmisorSucursalUbicacion": {
    "type": "object",
    "required": [
      "provincia",
      "canton",
      "distrito",
      "otrasSenas"
    ],
    "properties": {
      "provincia": {
        "type": "string",
        "pattern": "^[1-7]$"
      },
      "canton": {
        "type": "string",
        "pattern": "^\\d{2}$"
      },
      "distrito": {
        "type": "string",
        "pattern": "^\\d{2}$"
      },
      "barrio": {
        "type": "string",
        "minLength": 5,
        "maxLength": 50
      },
      "otrasSenas": {
        "type": "string",
        "minLength": 5,
        "maxLength": 250
      }
    }
  },
  "TotalIVADevuelto": {
    "oneOf": [
      {
        "type": "number",
        "minimum": 0
      },
      {
        "type": "string",
        "enum": [
          "auto"
        ]
      }
    ]
  },
  "Receptor": {
    "allOf": [
      {
        "$ref": "#/components/schemas/ReceptorCampos"
      },
      {
        "type": "object",
        "required": [
          "tipoIdentificacion",
          "numeroIdentificacion",
          "nombre"
        ]
      }
    ]
  },
  "ReceptorCampos": {
    "type": "object",
    "properties": {
      "tipoIdentificacion": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06"
        ]
      },
      "numeroIdentificacion": {
        "type": "string"
      },
      "nombre": {
        "type": "string",
        "minLength": 3,
        "maxLength": 100
      },
      "nombreComercial": {
        "type": "string",
        "maxLength": 80
      },
      "ubicacion": {
        "$ref": "#/components/schemas/Ubicacion"
      },
      "otrasSenasExtranjero": {
        "type": "string",
        "maxLength": 300
      },
      "telefono": {
        "$ref": "#/components/schemas/Telefono"
      },
      "correoElectronico": {
        "type": "string",
        "format": "email",
        "maxLength": 160
      },
      "codigoActividad": {
        "type": "string",
        "minLength": 6,
        "maxLength": 6,
        "pattern": "^[0-9]+(\\.[0-9]+)?$"
      }
    }
  },
  "Ubicacion": {
    "type": "object",
    "required": [
      "provincia",
      "canton",
      "distrito",
      "otrasSenas"
    ],
    "properties": {
      "provincia": {
        "type": "string",
        "pattern": "^[1-7]$"
      },
      "canton": {
        "type": "string",
        "pattern": "^\\d{2}$"
      },
      "distrito": {
        "type": "string",
        "pattern": "^\\d{2}$"
      },
      "barrio": {
        "type": "string",
        "minLength": 5,
        "maxLength": 50
      },
      "otrasSenas": {
        "type": "string",
        "minLength": 5,
        "maxLength": 250
      }
    }
  },
  "Telefono": {
    "type": "object",
    "required": [
      "numTelefono"
    ],
    "properties": {
      "codigoPais": {
        "type": "string",
        "pattern": "^\\d{1,3}$",
        "default": "506"
      },
      "numTelefono": {
        "type": "string",
        "pattern": "^\\d{3,20}$"
      }
    }
  },
  "LineItem": {
    "allOf": [
      {
        "$ref": "#/components/schemas/LineItemBase"
      },
      {
        "type": "object",
        "properties": {
          "detalleSurtido": {
            "type": "array",
            "minItems": 1,
            "maxItems": 20,
            "items": {
              "$ref": "#/components/schemas/ComponenteSurtido"
            }
          }
        }
      }
    ]
  },
  "LineItemBase": {
    "type": "object",
    "required": [
      "codigoCabys",
      "cantidad",
      "unidadMedida",
      "detalle",
      "precioUnitario"
    ],
    "properties": {
      "numeroLinea": {
        "type": "integer",
        "minimum": 1,
        "maximum": 1000
      },
      "codigoCabys": {
        "type": "string",
        "pattern": "^\\d{13}$"
      },
      "codigoComercial": {
        "type": "array",
        "maxItems": 5,
        "items": {
          "$ref": "#/components/schemas/CodigoComercial"
        }
      },
      "cantidad": {
        "type": "number",
        "minimum": 0
      },
      "unidadMedida": {
        "type": "string",
        "maxLength": 15
      },
      "unidadMedidaComercial": {
        "type": "string",
        "maxLength": 20
      },
      "tipoVenta": {
        "type": "string",
        "enum": [
          "servicio",
          "mercancia"
        ]
      },
      "tipoTransaccion": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "12",
          "13"
        ]
      },
      "detalle": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "numeroVINoSerie": {
        "oneOf": [
          {
            "type": "string",
            "maxLength": 17
          },
          {
            "type": "array",
            "items": {
              "type": "string",
              "maxLength": 17
            },
            "maxItems": 1000
          }
        ]
      },
      "registroMedicamento": {
        "type": "string",
        "maxLength": 100
      },
      "formaFarmaceutica": {
        "type": "string",
        "maxLength": 3
      },
      "precioUnitario": {
        "type": "number",
        "minimum": 0
      },
      "montoTotal": {
        "type": "number",
        "minimum": 0
      },
      "descuento": {
        "type": "array",
        "maxItems": 5,
        "items": {
          "$ref": "#/components/schemas/Descuento"
        }
      },
      "subtotal": {
        "type": "number",
        "minimum": 0
      },
      "ivaCobradoFabrica": {
        "type": "string",
        "enum": [
          "01",
          "02"
        ]
      },
      "baseImponible": {
        "type": "number",
        "minimum": 0
      },
      "exoneracion": {
        "allOf": [
          {
            "$ref": "#/components/schemas/Exoneracion"
          }
        ]
      },
      "impuesto": {
        "type": "array",
        "maxItems": 5,
        "items": {
          "$ref": "#/components/schemas/Impuesto"
        }
      },
      "impuestoNeto": {
        "type": "number",
        "minimum": 0
      },
      "montoTotalLinea": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "CodigoComercial": {
    "type": "object",
    "required": [
      "tipo",
      "codigo"
    ],
    "properties": {
      "tipo": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "99"
        ]
      },
      "codigo": {
        "type": "string",
        "maxLength": 20
      }
    }
  },
  "Descuento": {
    "type": "object",
    "required": [
      "montoDescuento",
      "codigoDescuento"
    ],
    "properties": {
      "montoDescuento": {
        "type": "number",
        "minimum": 0
      },
      "codigoDescuento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "99"
        ]
      },
      "codigoDescuentoOtro": {
        "type": "string",
        "minLength": 1,
        "maxLength": 100
      },
      "naturalezaDescuento": {
        "type": "string",
        "maxLength": 80
      }
    }
  },
  "Exoneracion": {
    "type": "object",
    "required": [
      "tipoDocumento",
      "numeroDocumento",
      "fechaEmision",
      "nombreInstitucion"
    ],
    "properties": {
      "tipoDocumento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "99"
        ]
      },
      "numeroDocumento": {
        "type": "string",
        "minLength": 3,
        "maxLength": 40
      },
      "fechaEmision": {
        "type": "string",
        "format": "date-time"
      },
      "nombreInstitucion": {
        "type": "string",
        "maxLength": 160
      },
      "porcentajeExoneracion": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "tarifaExonerada": {
        "type": "number",
        "maximum": 99.99
      },
      "montoExoneracion": {
        "type": "number"
      },
      "articulo": {
        "type": "integer",
        "minimum": 1
      },
      "inciso": {
        "type": "integer",
        "minimum": 0
      },
      "tipoDocumentoOTRO": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "nombreInstitucionOtros": {
        "type": "string",
        "minLength": 5,
        "maxLength": 160
      }
    }
  },
  "Impuesto": {
    "type": "object",
    "required": [
      "codigo"
    ],
    "properties": {
      "codigo": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "12",
          "99"
        ]
      },
      "codigoTarifa": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11"
        ]
      },
      "codigoTarifaOtro": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "tarifa": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "factorIVA": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "monto": {
        "type": "number",
        "minimum": 0
      },
      "datosImpuestoEspecifico": {
        "$ref": "#/components/schemas/DatosImpuestoEspecifico"
      },
      "montoExportacion": {
        "type": "number",
        "minimum": 0
      },
      "exoneracion": {
        "$ref": "#/components/schemas/Exoneracion"
      }
    }
  },
  "DatosImpuestoEspecifico": {
    "type": "object",
    "properties": {
      "cantidadUnidadMedida": {
        "type": "number",
        "minimum": 0
      },
      "impuestoUnidad": {
        "type": "number",
        "minimum": 0
      },
      "porcentaje": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "proporcion": {
        "type": "number",
        "minimum": 0
      },
      "volumenUnidadConsumo": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "ComponenteSurtido": {
    "type": "object",
    "required": [
      "codigoCabys",
      "cantidad",
      "unidadMedida",
      "detalle",
      "precioUnitario",
      "impuesto"
    ],
    "properties": {
      "codigoCabys": {
        "type": "string",
        "pattern": "^\\d{13}$"
      },
      "codigoComercial": {
        "type": "array",
        "maxItems": 5,
        "items": {
          "$ref": "#/components/schemas/CodigoComercial"
        }
      },
      "cantidad": {
        "type": "number"
      },
      "unidadMedida": {
        "type": "string",
        "maxLength": 15
      },
      "unidadMedidaComercial": {
        "type": "string",
        "maxLength": 20
      },
      "detalle": {
        "type": "string",
        "minLength": 3,
        "maxLength": 200
      },
      "precioUnitario": {
        "type": "number"
      },
      "descuento": {
        "type": "array",
        "maxItems": 5,
        "items": {
          "$ref": "#/components/schemas/DescuentoSurtido"
        }
      },
      "ivaCobradoFabrica": {
        "type": "string",
        "enum": [
          "01",
          "02"
        ]
      },
      "impuesto": {
        "type": "array",
        "minItems": 1,
        "maxItems": 1000,
        "items": {
          "$ref": "#/components/schemas/ImpuestoSurtido"
        }
      }
    }
  },
  "DescuentoSurtido": {
    "type": "object",
    "required": [
      "montoDescuento",
      "codigoDescuento"
    ],
    "properties": {
      "montoDescuento": {
        "type": "number",
        "minimum": 0
      },
      "codigoDescuento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "99"
        ]
      },
      "naturalezaDescuento": {
        "type": "string",
        "minLength": 3,
        "maxLength": 80
      }
    }
  },
  "ImpuestoSurtido": {
    "type": "object",
    "required": [
      "codigo"
    ],
    "properties": {
      "codigo": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "12",
          "99"
        ]
      },
      "codigoTarifa": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11"
        ]
      },
      "codigoTarifaOtro": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "tarifa": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "monto": {
        "type": "number",
        "minimum": 0
      },
      "datosImpuestoEspecifico": {
        "$ref": "#/components/schemas/DatosImpuestoEspecifico"
      }
    }
  },
  "Referencia": {
    "type": "object",
    "required": [
      "tipoDocumento",
      "fechaEmision"
    ],
    "properties": {
      "tipoDocumento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "99"
        ]
      },
      "numero": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "fechaEmision": {
        "type": "string",
        "format": "date-time"
      },
      "codigo": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "99"
        ]
      },
      "tipoDocRefOTRO": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "codigoReferenciaOTRO": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "razon": {
        "type": "string",
        "minLength": 1,
        "maxLength": 180
      }
    }
  },
  "FacturaRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle",
          "receptor"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "10",
              "12",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "totalIVADevuelto": {
            "$ref": "#/components/schemas/TotalIVADevuelto"
          },
          "receptor": {
            "$ref": "#/components/schemas/Receptor"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItem"
            }
          },
          "referencia": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/Referencia"
            }
          }
        }
      }
    ]
  },
  "ReceptorSinIdentificacion": {
    "allOf": [
      {
        "$ref": "#/components/schemas/ReceptorCampos"
      },
      {
        "type": "object",
        "required": [
          "nombre"
        ]
      }
    ]
  },
  "TiqueteRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "10",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "totalIVADevuelto": {
            "$ref": "#/components/schemas/TotalIVADevuelto"
          },
          "receptor": {
            "$ref": "#/components/schemas/ReceptorSinIdentificacion"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItem"
            }
          },
          "referencia": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/Referencia"
            }
          }
        }
      }
    ]
  },
  "LineItemNota": {
    "allOf": [
      {
        "$ref": "#/components/schemas/LineItem"
      },
      {
        "type": "object",
        "properties": {
          "partidaArancelaria": {
            "type": "string",
            "pattern": "^\\d{12}$"
          }
        }
      }
    ]
  },
  "ReferenciaNota": {
    "allOf": [
      {
        "$ref": "#/components/schemas/Referencia"
      },
      {
        "type": "object",
        "required": [
          "codigo"
        ]
      }
    ]
  },
  "NotaCreditoRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle",
          "referencia"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "09",
              "10",
              "11",
              "12",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "medioPago": {
            "$ref": "#/components/schemas/MedioPagoArray"
          },
          "plazoCredito": {
            "type": "string",
            "maxLength": 10
          },
          "totalIVADevuelto": {
            "$ref": "#/components/schemas/TotalIVADevuelto"
          },
          "receptor": {
            "$ref": "#/components/schemas/ReceptorSinIdentificacion"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItemNota"
            }
          },
          "referencia": {
            "type": "array",
            "minItems": 1,
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/ReferenciaNota"
            }
          }
        }
      }
    ]
  },
  "NotaDebitoRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle",
          "referencia"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "09",
              "10",
              "11",
              "12",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "medioPago": {
            "$ref": "#/components/schemas/MedioPagoArray"
          },
          "plazoCredito": {
            "type": "string",
            "maxLength": 10
          },
          "totalIVADevuelto": {
            "$ref": "#/components/schemas/TotalIVADevuelto"
          },
          "receptor": {
            "$ref": "#/components/schemas/ReceptorSinIdentificacion"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItemNota"
            }
          },
          "referencia": {
            "type": "array",
            "minItems": 1,
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/ReferenciaNota"
            }
          }
        }
      }
    ]
  },
  "ReceptorFEC": {
    "allOf": [
      {
        "$ref": "#/components/schemas/Receptor"
      }
    ]
  },
  "ReferenciaFEC": {
    "type": "object",
    "required": [
      "tipoDocumento",
      "fechaEmision",
      "numero",
      "codigo"
    ],
    "properties": {
      "tipoDocumento": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "17",
          "18",
          "19",
          "20",
          "99"
        ]
      },
      "fechaEmision": {
        "type": "string",
        "format": "date-time"
      },
      "numero": {
        "type": "string",
        "minLength": 1,
        "maxLength": 50
      },
      "codigo": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "04",
          "05",
          "06",
          "07",
          "08",
          "09",
          "10",
          "11",
          "12",
          "13",
          "14",
          "15",
          "16",
          "99"
        ]
      },
      "tipoDocRefOTRO": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "codigoReferenciaOTRO": {
        "type": "string",
        "minLength": 5,
        "maxLength": 100
      },
      "razon": {
        "type": "string",
        "minLength": 1,
        "maxLength": 180
      }
    }
  },
  "FacturaCompraRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle",
          "receptor",
          "referencia"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "10",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "receptor": {
            "$ref": "#/components/schemas/ReceptorFEC"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItemBase"
            }
          },
          "referencia": {
            "type": "array",
            "minItems": 1,
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/ReferenciaFEC"
            }
          }
        }
      }
    ]
  },
  "LineItemExport": {
    "allOf": [
      {
        "$ref": "#/components/schemas/LineItem"
      },
      {
        "type": "object",
        "properties": {
          "partidaArancelaria": {
            "type": "string",
            "pattern": "^\\d{12}$"
          }
        }
      }
    ]
  },
  "FacturaExportacionRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EmissionCommon"
      },
      {
        "type": "object",
        "required": [
          "detalle"
        ],
        "properties": {
          "condicionVenta": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06",
              "07",
              "08",
              "10",
              "13",
              "14",
              "15",
              "99"
            ]
          },
          "receptor": {
            "$ref": "#/components/schemas/ReceptorSinIdentificacion"
          },
          "detalle": {
            "type": "array",
            "minItems": 1,
            "maxItems": 1000,
            "items": {
              "$ref": "#/components/schemas/LineItemExport"
            }
          },
          "referencia": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/Referencia"
            }
          }
        }
      }
    ]
  },
  "ReciboPagoRequest": {
    "type": "object",
    "required": [
      "condicionVenta",
      "medioPago",
      "receptor",
      "detalle",
      "referencia"
    ],
    "properties": {
      "certificateId": {
        "type": "string",
        "pattern": "^[0-9a-fA-F]{24}$"
      },
      "emisorLegalId": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{9,12}$"
      },
      "environment": {
        "type": "string",
        "enum": [
          "sandbox",
          "production"
        ]
      },
      "clave": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "branchCode": {
        "type": "string",
        "pattern": "^\\d{3}$"
      },
      "terminalCode": {
        "type": "string",
        "pattern": "^\\d{5}$"
      },
      "consecutivoNumero": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{10}$"
      },
      "sustituye": {
        "type": "string"
      },
      "condicionVenta": {
        "type": "string",
        "enum": [
          "09",
          "11"
        ]
      },
      "medioPago": {
        "$ref": "#/components/schemas/MedioPagoArray"
      },
      "currency": {
        "type": "string",
        "minLength": 3,
        "maxLength": 3,
        "default": "CRC"
      },
      "exchangeRate": {
        "type": "number",
        "minimum": 0
      },
      "receptor": {
        "type": "object",
        "required": [
          "tipoIdentificacion",
          "numeroIdentificacion",
          "nombre"
        ],
        "properties": {
          "tipoIdentificacion": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05",
              "06"
            ]
          },
          "numeroIdentificacion": {
            "type": "string",
            "maxLength": 20
          },
          "nombre": {
            "type": "string",
            "minLength": 3,
            "maxLength": 100
          },
          "correoElectronico": {
            "type": "string",
            "format": "email",
            "maxLength": 160
          }
        }
      },
      "detalle": {
        "type": "array",
        "minItems": 1,
        "maxItems": 1000,
        "items": {
          "type": "object",
          "required": [
            "detalle",
            "subtotal"
          ],
          "properties": {
            "numeroLinea": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000
            },
            "detalle": {
              "type": "string",
              "minLength": 3,
              "maxLength": 200
            },
            "subtotal": {
              "type": "number",
              "minimum": 0
            },
            "montoTotal": {
              "type": "number",
              "minimum": 0
            },
            "impuesto": {
              "type": "array",
              "maxItems": 5,
              "items": {
                "type": "object",
                "required": [
                  "codigo"
                ],
                "properties": {
                  "codigo": {
                    "type": "string",
                    "enum": [
                      "01",
                      "02",
                      "03",
                      "04",
                      "05",
                      "06",
                      "07",
                      "08",
                      "12",
                      "99"
                    ]
                  },
                  "codigoTarifa": {
                    "type": "string",
                    "enum": [
                      "01",
                      "02",
                      "03",
                      "04",
                      "05",
                      "06",
                      "07",
                      "08",
                      "09",
                      "10",
                      "11"
                    ]
                  },
                  "tarifa": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "factorIVA": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1
                  },
                  "monto": {
                    "type": "number",
                    "minimum": 0
                  },
                  "codigoOtro": {
                    "type": "string",
                    "minLength": 5,
                    "maxLength": 100
                  }
                }
              }
            }
          }
        }
      },
      "referencia": {
        "type": "array",
        "minItems": 1,
        "maxItems": 10,
        "items": {
          "type": "object",
          "required": [
            "tipoDocumento",
            "numero",
            "fechaEmision"
          ],
          "properties": {
            "tipoDocumento": {
              "type": "string",
              "enum": [
                "01",
                "02",
                "03",
                "04",
                "05",
                "06",
                "07",
                "08",
                "09",
                "10",
                "11",
                "12",
                "13",
                "14",
                "15",
                "16",
                "17",
                "18",
                "19",
                "20",
                "99"
              ]
            },
            "numero": {
              "type": "string",
              "pattern": "^[0-9A-Za-z]{50}$"
            },
            "fechaEmision": {
              "type": "string",
              "format": "date-time"
            },
            "codigo": {
              "type": "string",
              "enum": [
                "01",
                "02",
                "04",
                "05",
                "06",
                "07",
                "08",
                "09",
                "10",
                "11",
                "12",
                "13",
                "14",
                "15",
                "16",
                "17",
                "99"
              ]
            },
            "codigoReferenciaOTRO": {
              "type": "string",
              "minLength": 5,
              "maxLength": 100
            },
            "razon": {
              "type": "string",
              "maxLength": 180
            }
          }
        }
      },
      "observaciones": {
        "type": "string",
        "maxLength": 500
      },
      "pdfBase64": {
        "type": "string"
      },
      "plantillaPdf": {
        "type": "string",
        "enum": [
          "estandar",
          "clasica",
          "minimalista",
          "compacta",
          "elegante",
          "tecnica"
        ]
      }
    }
  },
  "MensajeReceptorRequest": {
    "type": "object",
    "required": [
      "claveOriginal",
      "fechaEmisionDoc",
      "mensaje",
      "emisor",
      "totalFactura"
    ],
    "properties": {
      "certificateId": {
        "type": "string",
        "pattern": "^[0-9a-fA-F]{24}$"
      },
      "emisorLegalId": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{9,12}$"
      },
      "environment": {
        "type": "string",
        "enum": [
          "sandbox",
          "production"
        ]
      },
      "allowResend": {
        "type": "boolean",
        "default": false
      },
      "claveOriginal": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "fechaEmisionDoc": {
        "type": "string",
        "format": "date-time"
      },
      "mensaje": {
        "type": "string",
        "enum": [
          "05",
          "06",
          "07"
        ]
      },
      "detalleMensaje": {
        "type": "string",
        "minLength": 5,
        "maxLength": 160
      },
      "emisor": {
        "type": "object",
        "required": [
          "tipoIdentificacion",
          "numeroIdentificacion"
        ],
        "properties": {
          "tipoIdentificacion": {
            "type": "string",
            "enum": [
              "01",
              "02",
              "03",
              "04",
              "05"
            ]
          },
          "numeroIdentificacion": {
            "type": "string",
            "minLength": 9,
            "maxLength": 20
          }
        }
      },
      "totalFactura": {
        "type": "number",
        "minimum": 0
      },
      "codigoActividad": {
        "type": "string",
        "minLength": 6,
        "maxLength": 6,
        "pattern": "^[0-9]+(\\.[0-9]+)?$"
      },
      "condicionImpuesto": {
        "type": "string",
        "enum": [
          "01",
          "02",
          "03",
          "04",
          "05"
        ]
      },
      "montoTotalImpuesto": {
        "type": "number",
        "minimum": 0
      },
      "montoTotalImpuestoAcreditar": {
        "type": "number",
        "minimum": 0
      },
      "montoTotalImpuestoAplicarGastoCosto": {
        "type": "number",
        "minimum": 0
      },
      "montoTotalDeGastoAplicable": {
        "type": "number",
        "minimum": 0
      },
      "numeroCedulaResponsable": {
        "type": "string",
        "maxLength": 20
      },
      "numeroCedulaCondicion": {
        "type": "string",
        "maxLength": 20
      },
      "clave": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "claveIntegrador": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{50}$"
      },
      "branchCode": {
        "type": "string",
        "pattern": "^\\d{3}$"
      },
      "terminalCode": {
        "type": "string",
        "pattern": "^\\d{5}$"
      },
      "consecutivoNumero": {
        "type": "string",
        "pattern": "^[0-9A-Za-z]{10}$"
      },
      "codigoSeguridad": {
        "type": "string",
        "pattern": "^\\d{8}$"
      },
      "situacion": {
        "type": "string",
        "enum": [
          "1",
          "2",
          "3"
        ],
        "default": "1"
      },
      "fechaEmision": {
        "type": "string",
        "format": "date-time"
      }
    }
  }
};
