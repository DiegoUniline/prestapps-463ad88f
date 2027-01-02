export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      amortizacion: {
        Row: {
          es_capital: boolean
          tasa: number | null
          capital_abonado: number
          interes_ahorrado: number
          avisado: boolean | null
          capital: number | null
          capital_interes: number | null
          capital_pagado: number | null
          descuento_interes: number
          descuento_mora: number | null
          dias_atraso: number | null
          empresa: string | null
          empresa_id: string | null
          fecha_calculo: string | null
          fecha_pagada: string | null
          fecha_vencimiento: string
          id: string
          interes: number | null
          interes_pagado: number | null
          mora: number | null
          mora_pagada: number | null
          num_cuota: number
          pagada_inicial: boolean
          prestamo_id: string
          saldo_capital: number | null
          saldo_interes: number | null
          saldo_mora: number | null
          saldo_total: number | null
          status: string | null
        }
        Insert: {
          es_capital?: boolean
          tasa?: number | null
          capital_abonado?: number
          interes_ahorrado?: number
          avisado?: boolean | null
          capital?: number | null
          capital_interes?: number | null
          capital_pagado?: number | null
          descuento_interes?: number
          descuento_mora?: number | null
          dias_atraso?: number | null
          empresa?: string | null
          empresa_id?: string | null
          fecha_calculo?: string | null
          fecha_pagada?: string | null
          fecha_vencimiento: string
          id?: string
          interes?: number | null
          interes_pagado?: number | null
          mora?: number | null
          mora_pagada?: number | null
          num_cuota: number
          pagada_inicial?: boolean
          prestamo_id: string
          saldo_capital?: number | null
          saldo_interes?: number | null
          saldo_mora?: number | null
          saldo_total?: number | null
          status?: string | null
        }
        Update: {
          es_capital?: boolean
          tasa?: number | null
          capital_abonado?: number
          interes_ahorrado?: number
          avisado?: boolean | null
          capital?: number | null
          capital_interes?: number | null
          capital_pagado?: number | null
          descuento_interes?: number
          descuento_mora?: number | null
          dias_atraso?: number | null
          empresa?: string | null
          empresa_id?: string | null
          fecha_calculo?: string | null
          fecha_pagada?: string | null
          fecha_vencimiento?: string
          id?: string
          interes?: number | null
          interes_pagado?: number | null
          mora?: number | null
          mora_pagada?: number | null
          num_cuota?: number
          pagada_inicial?: boolean
          prestamo_id?: string
          saldo_capital?: number | null
          saldo_interes?: number | null
          saldo_mora?: number | null
          saldo_total?: number | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "amortizacion_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "amortizacion_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
        ]
      }
      buro_consultas: {
        Row: {
          autorizacion_fecha: string
          autorizacion_path: string | null
          cliente_id: string | null
          consultado_por: string | null
          created_at: string
          empresa_id: string
          error: string | null
          estatus: string
          folio_consulta: string | null
          id: string
          intentos: number
          precio: number | null
          proveedor: string
          razon_social: string | null
          respuesta: Json | null
          resumen: Json | null
          rfc: string
          score: number | null
          tipo_persona: string
          updated_at: string
        }
        Insert: {
          autorizacion_fecha: string
          autorizacion_path?: string | null
          cliente_id?: string | null
          consultado_por?: string | null
          created_at?: string
          empresa_id: string
          error?: string | null
          estatus?: string
          folio_consulta?: string | null
          id?: string
          intentos?: number
          precio?: number | null
          proveedor?: string
          razon_social?: string | null
          respuesta?: Json | null
          resumen?: Json | null
          rfc: string
          score?: number | null
          tipo_persona?: string
          updated_at?: string
        }
        Update: {
          autorizacion_fecha?: string
          autorizacion_path?: string | null
          cliente_id?: string | null
          consultado_por?: string | null
          created_at?: string
          empresa_id?: string
          error?: string | null
          estatus?: string
          folio_consulta?: string | null
          id?: string
          intentos?: number
          precio?: number | null
          proveedor?: string
          razon_social?: string | null
          respuesta?: Json | null
          resumen?: Json | null
          rfc?: string
          score?: number | null
          tipo_persona?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "buro_consultas_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buro_consultas_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      buro_creditos_mov: {
        Row: {
          cantidad: number
          consulta_id: string | null
          created_at: string
          created_by: string | null
          empresa_id: string
          id: string
          nota: string | null
          saldo: number
          tipo: string
        }
        Insert: {
          cantidad: number
          consulta_id?: string | null
          created_at?: string
          created_by?: string | null
          empresa_id: string
          id?: string
          nota?: string | null
          saldo: number
          tipo: string
        }
        Update: {
          cantidad?: number
          consulta_id?: string | null
          created_at?: string
          created_by?: string | null
          empresa_id?: string
          id?: string
          nota?: string | null
          saldo?: number
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "buro_creditos_mov_consulta_id_fkey"
            columns: ["consulta_id"]
            isOneToOne: false
            referencedRelation: "buro_consultas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buro_creditos_mov_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      buro_empresa_config: {
        Row: {
          creditos: number
          empresa_id: string
          habilitado: boolean
          precio_consulta: number
          updated_at: string
        }
        Insert: {
          creditos?: number
          empresa_id: string
          habilitado?: boolean
          precio_consulta?: number
          updated_at?: string
        }
        Update: {
          creditos?: number
          empresa_id?: string
          habilitado?: boolean
          precio_consulta?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "buro_empresa_config_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cajas: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
          saldo_actual: number | null
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
          saldo_actual?: number | null
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
          saldo_actual?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "cajas_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_cuotas: {
        Row: {
          activo: boolean
          comision_cobrador: number
          comision_colocador: number
          created_at: string | null
          empresa_id: string | null
          frecuencia: Database["public"]["Enums"]["frecuencia_pago"]
          id: string
          modalidad: Database["public"]["Enums"]["prestamo_modalidad"]
          nombre: string
          num_cuotas: number
          tasa_interes: number
          tipo_mora: Database["public"]["Enums"]["tipo_mora"]
          valor_mora: number
        }
        Insert: {
          activo?: boolean
          comision_cobrador?: number
          comision_colocador?: number
          created_at?: string | null
          empresa_id?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"]
          id?: string
          modalidad?: Database["public"]["Enums"]["prestamo_modalidad"]
          nombre: string
          num_cuotas?: number
          tasa_interes?: number
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"]
          valor_mora?: number
        }
        Update: {
          activo?: boolean
          comision_cobrador?: number
          comision_colocador?: number
          created_at?: string | null
          empresa_id?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"]
          id?: string
          modalidad?: Database["public"]["Enums"]["prestamo_modalidad"]
          nombre?: string
          num_cuotas?: number
          tasa_interes?: number
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"]
          valor_mora?: number
        }
        Relationships: [
          {
            foreignKeyName: "cat_cuotas_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_estados_civiles: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "cat_estados_civiles_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_estados_prestamo: {
        Row: {
          activo: boolean
          color: string | null
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          activo?: boolean
          color?: string | null
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          activo?: boolean
          color?: string | null
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "cat_estados_prestamo_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_frecuencias_pago: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "cat_frecuencias_pago_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_metodos_pago: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
          requiere_validacion: boolean
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
          requiere_validacion?: boolean
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
          requiere_validacion?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "cat_metodos_pago_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_situaciones_laborales: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "cat_situaciones_laborales_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cat_tipos_documento: {
        Row: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "cat_tipos_documento_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      circulo_config: {
        Row: {
          activo: boolean
          api_key: string | null
          api_url: string | null
          api_url_pf: string | null
          cdc_public_key: string | null
          certificado: string | null
          id: number
          password: string | null
          private_key: string | null
          updated_at: string
          usuario: string | null
        }
        Insert: {
          activo?: boolean
          api_key?: string | null
          api_url?: string | null
          api_url_pf?: string | null
          cdc_public_key?: string | null
          certificado?: string | null
          id?: number
          password?: string | null
          private_key?: string | null
          updated_at?: string
          usuario?: string | null
        }
        Update: {
          activo?: boolean
          api_key?: string | null
          api_url?: string | null
          api_url_pf?: string | null
          cdc_public_key?: string | null
          certificado?: string | null
          id?: number
          password?: string | null
          private_key?: string | null
          updated_at?: string
          usuario?: string | null
        }
        Relationships: []
      }
      client_errors: {
        Row: {
          created_at: string
          empresa_id: string | null
          extra: Json | null
          id: number
          mensaje: string
          stack: string | null
          url: string | null
          user_agent: string | null
          user_id: string | null
          version: string | null
        }
        Insert: {
          created_at?: string
          empresa_id?: string | null
          extra?: Json | null
          id?: never
          mensaje: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
          version?: string | null
        }
        Update: {
          created_at?: string
          empresa_id?: string | null
          extra?: Json | null
          id?: never
          mensaje?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
          version?: string | null
        }
        Relationships: []
      }
      clientes: {
        Row: {
          activo: boolean | null
          apellido_materno: string | null
          apellido_paterno: string | null
          aval_direccion: string | null
          aval_dni: string | null
          aval_nombre: string | null
          aval_parentesco: string | null
          aval_telefono: string | null
          correo: string | null
          created_at: string | null
          curp: string | null
          dependientes: number | null
          direccion: string | null
          direccion_trabajo: string | null
          dni: string | null
          documento_identidad:
            | Database["public"]["Enums"]["documento_tipo"]
            | null
          dom_calle: string | null
          dom_ciudad: string | null
          dom_colonia: string | null
          dom_cp: string | null
          dom_estado: string | null
          dom_municipio: string | null
          dom_numero: string | null
          empresa_id: string | null
          estado: Database["public"]["Enums"]["cliente_estado"] | null
          estado_civil: Database["public"]["Enums"]["estado_civil"] | null
          fecha_nacimiento: string | null
          foto_cliente: string | null
          gastos_mensuales: number | null
          gps_lat: number | null
          gps_lng: number | null
          id: string
          id_cliente: string
          ingresos: number | null
          lada_pais: string | null
          nombre_completo: string
          nombres: string | null
          notas: string | null
          razon_social: string | null
          ref1_nombre: string | null
          ref1_parentesco: string | null
          ref1_telefono: string | null
          ref2_nombre: string | null
          ref2_parentesco: string | null
          ref2_telefono: string | null
          rfc: string | null
          sexo: Database["public"]["Enums"]["sexo_tipo"] | null
          situacion_laboral:
            | Database["public"]["Enums"]["situacion_laboral"]
            | null
          telefono: string | null
          tipo_persona: string
          tipo_vivienda: string | null
          trabajo_antiguedad: string | null
          trabajo_cargo: string | null
          trabajo_empresa: string | null
          trabajo_telefono: string | null
        }
        Insert: {
          activo?: boolean | null
          apellido_materno?: string | null
          apellido_paterno?: string | null
          aval_direccion?: string | null
          aval_dni?: string | null
          aval_nombre?: string | null
          aval_parentesco?: string | null
          aval_telefono?: string | null
          correo?: string | null
          created_at?: string | null
          curp?: string | null
          dependientes?: number | null
          direccion?: string | null
          direccion_trabajo?: string | null
          dni?: string | null
          documento_identidad?:
            | Database["public"]["Enums"]["documento_tipo"]
            | null
          dom_calle?: string | null
          dom_ciudad?: string | null
          dom_colonia?: string | null
          dom_cp?: string | null
          dom_estado?: string | null
          dom_municipio?: string | null
          dom_numero?: string | null
          empresa_id?: string | null
          estado?: Database["public"]["Enums"]["cliente_estado"] | null
          estado_civil?: Database["public"]["Enums"]["estado_civil"] | null
          fecha_nacimiento?: string | null
          foto_cliente?: string | null
          gastos_mensuales?: number | null
          gps_lat?: number | null
          gps_lng?: number | null
          id?: string
          id_cliente?: string
          ingresos?: number | null
          lada_pais?: string | null
          nombre_completo: string
          nombres?: string | null
          notas?: string | null
          razon_social?: string | null
          ref1_nombre?: string | null
          ref1_parentesco?: string | null
          ref1_telefono?: string | null
          ref2_nombre?: string | null
          ref2_parentesco?: string | null
          ref2_telefono?: string | null
          rfc?: string | null
          sexo?: Database["public"]["Enums"]["sexo_tipo"] | null
          situacion_laboral?:
            | Database["public"]["Enums"]["situacion_laboral"]
            | null
          telefono?: string | null
          tipo_persona?: string
          tipo_vivienda?: string | null
          trabajo_antiguedad?: string | null
          trabajo_cargo?: string | null
          trabajo_empresa?: string | null
          trabajo_telefono?: string | null
        }
        Update: {
          activo?: boolean | null
          apellido_materno?: string | null
          apellido_paterno?: string | null
          aval_direccion?: string | null
          aval_dni?: string | null
          aval_nombre?: string | null
          aval_parentesco?: string | null
          aval_telefono?: string | null
          correo?: string | null
          created_at?: string | null
          curp?: string | null
          dependientes?: number | null
          direccion?: string | null
          direccion_trabajo?: string | null
          dni?: string | null
          documento_identidad?:
            | Database["public"]["Enums"]["documento_tipo"]
            | null
          dom_calle?: string | null
          dom_ciudad?: string | null
          dom_colonia?: string | null
          dom_cp?: string | null
          dom_estado?: string | null
          dom_municipio?: string | null
          dom_numero?: string | null
          empresa_id?: string | null
          estado?: Database["public"]["Enums"]["cliente_estado"] | null
          estado_civil?: Database["public"]["Enums"]["estado_civil"] | null
          fecha_nacimiento?: string | null
          foto_cliente?: string | null
          gastos_mensuales?: number | null
          gps_lat?: number | null
          gps_lng?: number | null
          id?: string
          id_cliente?: string
          ingresos?: number | null
          lada_pais?: string | null
          nombre_completo?: string
          nombres?: string | null
          notas?: string | null
          razon_social?: string | null
          ref1_nombre?: string | null
          ref1_parentesco?: string | null
          ref1_telefono?: string | null
          ref2_nombre?: string | null
          ref2_parentesco?: string | null
          ref2_telefono?: string | null
          rfc?: string | null
          sexo?: Database["public"]["Enums"]["sexo_tipo"] | null
          situacion_laboral?:
            | Database["public"]["Enums"]["situacion_laboral"]
            | null
          telefono?: string | null
          tipo_persona?: string
          tipo_vivienda?: string | null
          trabajo_antiguedad?: string | null
          trabajo_cargo?: string | null
          trabajo_empresa?: string | null
          trabajo_telefono?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clientes_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      cortes: {
        Row: {
          caja_id: string
          cobrador_id: string
          created_at: string | null
          empresa_id: string | null
          id: string
          monto_comision: number
          monto_depositado: number
          monto_efectivo: number
          periodo_desde: string | null
          periodo_hasta: string | null
          porcentaje_usado: number
          total_cobrado: number
        }
        Insert: {
          caja_id: string
          cobrador_id: string
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          monto_comision?: number
          monto_depositado?: number
          monto_efectivo?: number
          periodo_desde?: string | null
          periodo_hasta?: string | null
          porcentaje_usado?: number
          total_cobrado?: number
        }
        Update: {
          caja_id?: string
          cobrador_id?: string
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          monto_comision?: number
          monto_depositado?: number
          monto_efectivo?: number
          periodo_desde?: string | null
          periodo_hasta?: string | null
          porcentaje_usado?: number
          total_cobrado?: number
        }
        Relationships: [
          {
            foreignKeyName: "cortes_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cortes_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_gestiones: {
        Row: {
          foto: string | null
          gps_lat: number | null
          gps_lng: number | null
          gps_precision: number | null
          cliente_id: string
          created_at: string | null
          empresa_id: string | null
          fecha_seguimiento: string | null
          id: string
          notas: string | null
          prestamo_id: string
          registrado_por: string | null
          resultado: string
          tipo_gestion: string
        }
        Insert: {
          foto?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          gps_precision?: number | null
          cliente_id: string
          created_at?: string | null
          empresa_id?: string | null
          fecha_seguimiento?: string | null
          id?: string
          notas?: string | null
          prestamo_id: string
          registrado_por?: string | null
          resultado: string
          tipo_gestion: string
        }
        Update: {
          foto?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          gps_precision?: number | null
          cliente_id?: string
          created_at?: string | null
          empresa_id?: string | null
          fecha_seguimiento?: string | null
          id?: string
          notas?: string | null
          prestamo_id?: string
          registrado_por?: string | null
          resultado?: string
          tipo_gestion?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_gestiones_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_gestiones_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_gestiones_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
        ]
      }
      cron_runs: {
        Row: {
          nombre: string
          ultimo: string
        }
        Insert: {
          nombre: string
          ultimo?: string
        }
        Update: {
          nombre?: string
          ultimo?: string
        }
        Relationships: []
      }
      empresa_config: {
        Row: {
          contrato_interes: string | null
          interes_por_dias: boolean
          pagare_interes: string | null
          condonacion_tope: number
          pagare_activo: boolean
          pagare_plantilla: string | null
          tramite_pasos: Json
          permite_abono_capital: boolean
          contrato_campos: Json | null
          contrato_plantilla: string | null
          created_at: string | null
          empresa_id: string
          id: string
          ticket_campos: Json | null
          ticket_encabezado: string | null
          ticket_mostrar_logo: boolean | null
          ticket_pie: string | null
          updated_at: string | null
        }
        Insert: {
          contrato_interes?: string | null
          interes_por_dias?: boolean
          pagare_interes?: string | null
          condonacion_tope?: number
          pagare_activo?: boolean
          pagare_plantilla?: string | null
          tramite_pasos?: Json
          permite_abono_capital?: boolean
          contrato_campos?: Json | null
          contrato_plantilla?: string | null
          created_at?: string | null
          empresa_id: string
          id?: string
          ticket_campos?: Json | null
          ticket_encabezado?: string | null
          ticket_mostrar_logo?: boolean | null
          ticket_pie?: string | null
          updated_at?: string | null
        }
        Update: {
          contrato_interes?: string | null
          interes_por_dias?: boolean
          pagare_interes?: string | null
          condonacion_tope?: number
          pagare_activo?: boolean
          pagare_plantilla?: string | null
          tramite_pasos?: Json
          permite_abono_capital?: boolean
          contrato_campos?: Json | null
          contrato_plantilla?: string | null
          created_at?: string | null
          empresa_id?: string
          id?: string
          ticket_campos?: Json | null
          ticket_encabezado?: string | null
          ticket_mostrar_logo?: boolean | null
          ticket_pie?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "empresa_config_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      empresas: {
        Row: {
          activa: boolean
          corte_color_cobrado: string
          corte_dia_semana: number
          created_at: string | null
          dias_gracia: number
          dias_por_vencer: number
          direccion: string | null
          id: string
          lada_pais: string
          logo_url: string | null
          max_usuarios: number
          moneda_codigo: string
          moneda_simbolo: string
          nombre: string
          plan: string
          ruc: string | null
          telefono: string | null
        }
        Insert: {
          activa?: boolean
          corte_color_cobrado?: string
          corte_dia_semana?: number
          created_at?: string | null
          dias_gracia?: number
          dias_por_vencer?: number
          direccion?: string | null
          id?: string
          lada_pais?: string
          logo_url?: string | null
          max_usuarios?: number
          moneda_codigo?: string
          moneda_simbolo?: string
          nombre: string
          plan?: string
          ruc?: string | null
          telefono?: string | null
        }
        Update: {
          activa?: boolean
          corte_color_cobrado?: string
          corte_dia_semana?: number
          created_at?: string | null
          dias_gracia?: number
          dias_por_vencer?: number
          direccion?: string | null
          id?: string
          lada_pais?: string
          logo_url?: string | null
          max_usuarios?: number
          moneda_codigo?: string
          moneda_simbolo?: string
          nombre?: string
          plan?: string
          ruc?: string | null
          telefono?: string | null
        }
        Relationships: []
      }
      facturas: {
        Row: {
          creado_en: string | null
          descuento_porcentaje: number | null
          empresa_id: string | null
          es_prorrateo: boolean | null
          estado: string | null
          fecha_emision: string | null
          fecha_pago: string | null
          fecha_vencimiento: string | null
          id: string
          num_usuarios: number
          numero_factura: string | null
          periodo_fin: string
          periodo_inicio: string
          precio_unitario: number
          stripe_invoice_id: string | null
          stripe_payment_intent_id: string | null
          subtotal: number
          suscripcion_id: string | null
          total: number
        }
        Insert: {
          creado_en?: string | null
          descuento_porcentaje?: number | null
          empresa_id?: string | null
          es_prorrateo?: boolean | null
          estado?: string | null
          fecha_emision?: string | null
          fecha_pago?: string | null
          fecha_vencimiento?: string | null
          id?: string
          num_usuarios: number
          numero_factura?: string | null
          periodo_fin: string
          periodo_inicio: string
          precio_unitario: number
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          subtotal: number
          suscripcion_id?: string | null
          total: number
        }
        Update: {
          creado_en?: string | null
          descuento_porcentaje?: number | null
          empresa_id?: string | null
          es_prorrateo?: boolean | null
          estado?: string | null
          fecha_emision?: string | null
          fecha_pago?: string | null
          fecha_vencimiento?: string | null
          id?: string
          num_usuarios?: number
          numero_factura?: string | null
          periodo_fin?: string
          periodo_inicio?: string
          precio_unitario?: number
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
          subtotal?: number
          suscripcion_id?: string | null
          total?: number
        }
        Relationships: [
          {
            foreignKeyName: "facturas_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facturas_suscripcion_id_fkey"
            columns: ["suscripcion_id"]
            isOneToOne: false
            referencedRelation: "suscripciones"
            referencedColumns: ["id"]
          },
        ]
      }
      hades_config: {
        Row: {
          caja_id: string | null
          empresa_id: string
          perfil_id: string | null
          plantillas: Json
          stripe_conexion_id: string | null
          stripe_estado: string | null
          updated_at: string
          wa_conexion_id: string | null
          wa_estado: string | null
          wa_numero: string | null
        }
        Insert: {
          caja_id?: string | null
          empresa_id: string
          perfil_id?: string | null
          plantillas?: Json
          stripe_conexion_id?: string | null
          stripe_estado?: string | null
          updated_at?: string
          wa_conexion_id?: string | null
          wa_estado?: string | null
          wa_numero?: string | null
        }
        Update: {
          caja_id?: string | null
          empresa_id?: string
          perfil_id?: string | null
          plantillas?: Json
          stripe_conexion_id?: string | null
          stripe_estado?: string | null
          updated_at?: string
          wa_conexion_id?: string | null
          wa_estado?: string | null
          wa_numero?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "hades_config_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hades_config_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      intentos_cobro: {
        Row: {
          creado_en: string | null
          error_mensaje: string | null
          estado: string | null
          factura_id: string | null
          id: string
          monto: number
          stripe_charge_id: string | null
        }
        Insert: {
          creado_en?: string | null
          error_mensaje?: string | null
          estado?: string | null
          factura_id?: string | null
          id?: string
          monto: number
          stripe_charge_id?: string | null
        }
        Update: {
          creado_en?: string | null
          error_mensaje?: string | null
          estado?: string | null
          factura_id?: string | null
          id?: string
          monto?: number
          stripe_charge_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "intentos_cobro_factura_id_fkey"
            columns: ["factura_id"]
            isOneToOne: false
            referencedRelation: "facturas"
            referencedColumns: ["id"]
          },
        ]
      }
      movimientos_caja: {
        Row: {
          caja_id: string
          concepto: string | null
          created_at: string | null
          empresa_id: string | null
          id: string
          monto: number
          prestamo_id: string | null
          registrado_por: string | null
          tipo: Database["public"]["Enums"]["movimiento_tipo"]
        }
        Insert: {
          caja_id: string
          concepto?: string | null
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          monto: number
          prestamo_id?: string | null
          registrado_por?: string | null
          tipo: Database["public"]["Enums"]["movimiento_tipo"]
        }
        Update: {
          caja_id?: string
          concepto?: string | null
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          monto?: number
          prestamo_id?: string | null
          registrado_por?: string | null
          tipo?: Database["public"]["Enums"]["movimiento_tipo"]
        }
        Relationships: [
          {
            foreignKeyName: "movimientos_caja_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_caja_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_caja_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
        ]
      }
      notificaciones: {
        Row: {
          created_at: string
          empresa_id: string
          id: string
          leida: boolean
          link: string | null
          mensaje: string | null
          read_at: string | null
          tipo: string
          titulo: string
          user_id: string
        }
        Insert: {
          created_at?: string
          empresa_id: string
          id?: string
          leida?: boolean
          link?: string | null
          mensaje?: string | null
          read_at?: string | null
          tipo?: string
          titulo: string
          user_id: string
        }
        Update: {
          created_at?: string
          empresa_id?: string
          id?: string
          leida?: boolean
          link?: string | null
          mensaje?: string | null
          read_at?: string | null
          tipo?: string
          titulo?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notificaciones_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      otp_registro: {
        Row: {
          code_hash: string
          created_at: string
          email: string
          expires_at: string
          id: string
          intentos: number
          telefono: string
          usado: boolean
        }
        Insert: {
          code_hash: string
          created_at?: string
          email: string
          expires_at: string
          id?: string
          intentos?: number
          telefono: string
          usado?: boolean
        }
        Update: {
          code_hash?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          intentos?: number
          telefono?: string
          usado?: boolean
        }
        Relationships: []
      }
      pagos: {
        Row: {
          abono_capital: number
          excedente: string | null
          interes_ahorrado: number
          motivo_condonacion: string | null
          anulado: boolean
          anulado_en: string | null
          anulado_por: string | null
          aplicado_capital: number | null
          aplicado_interes: number | null
          aplicado_mora: number | null
          caja_id: string | null
          cobrador_id: string | null
          corte_id: string | null
          created_at: string | null
          cuota_id: string | null
          descuentos: Json | null
          empresa_id: string | null
          fecha_pago: string | null
          gps_lat: number | null
          gps_lng: number | null
          grupo_id: string | null
          id: string
          liquidacion: boolean
          metodo_pago: string | null
          monto_recibido: number
          motivo_anulacion: string | null
          prestamo_id: string
          registrado_por: string | null
          ruta_id: string | null
        }
        Insert: {
          abono_capital?: number
          excedente?: string | null
          interes_ahorrado?: number
          motivo_condonacion?: string | null
          anulado?: boolean
          anulado_en?: string | null
          anulado_por?: string | null
          aplicado_capital?: number | null
          aplicado_interes?: number | null
          aplicado_mora?: number | null
          caja_id?: string | null
          cobrador_id?: string | null
          corte_id?: string | null
          created_at?: string | null
          cuota_id?: string | null
          descuentos?: Json | null
          empresa_id?: string | null
          fecha_pago?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          grupo_id?: string | null
          id?: string
          liquidacion?: boolean
          metodo_pago?: string | null
          monto_recibido: number
          motivo_anulacion?: string | null
          prestamo_id: string
          registrado_por?: string | null
          ruta_id?: string | null
        }
        Update: {
          abono_capital?: number
          excedente?: string | null
          interes_ahorrado?: number
          motivo_condonacion?: string | null
          anulado?: boolean
          anulado_en?: string | null
          anulado_por?: string | null
          aplicado_capital?: number | null
          aplicado_interes?: number | null
          aplicado_mora?: number | null
          caja_id?: string | null
          cobrador_id?: string | null
          corte_id?: string | null
          created_at?: string | null
          cuota_id?: string | null
          descuentos?: Json | null
          empresa_id?: string | null
          fecha_pago?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          grupo_id?: string | null
          id?: string
          liquidacion?: boolean
          metodo_pago?: string | null
          monto_recibido?: number
          motivo_anulacion?: string | null
          prestamo_id?: string
          registrado_por?: string | null
          ruta_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pagos_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_corte_id_fkey"
            columns: ["corte_id"]
            isOneToOne: false
            referencedRelation: "cortes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_cuota_id_fkey"
            columns: ["cuota_id"]
            isOneToOne: false
            referencedRelation: "amortizacion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_ruta_id_fkey"
            columns: ["ruta_id"]
            isOneToOne: false
            referencedRelation: "rutas"
            referencedColumns: ["id"]
          },
        ]
      }
      planes: {
        Row: {
          activo: boolean | null
          creado_en: string | null
          descripcion: string | null
          id: string
          nombre: string
          precio_base_mes: number
          precio_usuario_extra: number
          stripe_price_id: string | null
          stripe_product_id: string | null
          usuarios_incluidos: number
        }
        Insert: {
          activo?: boolean | null
          creado_en?: string | null
          descripcion?: string | null
          id?: string
          nombre: string
          precio_base_mes: number
          precio_usuario_extra?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          usuarios_incluidos?: number
        }
        Update: {
          activo?: boolean | null
          creado_en?: string | null
          descripcion?: string | null
          id?: string
          nombre?: string
          precio_base_mes?: number
          precio_usuario_extra?: number
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          usuarios_incluidos?: number
        }
        Relationships: []
      }
      prestamos: {
        Row: {
          ancla_fecha: string | null
          ancla_num: number | null
          dias_ignorados: number[]
          interes_por_dias: boolean
          caja_id: string | null
          cancelado_en: string | null
          cancelado_por: string | null
          cliente_id: string
          cobrador_id: string | null
          cobro_automatico_stripe: boolean
          codigo_interno: string | null
          created_at: string | null
          cuota_calculada: number | null
          cuota_redondeada: number | null
          empresa: string | null
          empresa_id: string | null
          estado: Database["public"]["Enums"]["prestamo_estado"] | null
          fecha_primer_pago: string | null
          fecha_registro: string | null
          frecuencia: Database["public"]["Enums"]["frecuencia_pago"]
          gastos_legales: number | null
          generado_por: string | null
          gps_lat: number | null
          gps_lng: number | null
          id: string
          id_prestamo: string
          modalidad: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado: number
          monto_total_pagar: number | null
          motivo_cancelacion: string | null
          notas: string | null
          num_cuotas: number
          reestructurado_de: string | null
          ruta_id: string | null
          tasa_interes: number | null
          tipo_cuenta: string
          tipo_mora: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora: number | null
        }
        Insert: {
          ancla_fecha?: string | null
          ancla_num?: number | null
          dias_ignorados?: number[]
          interes_por_dias?: boolean
          caja_id?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cliente_id: string
          cobrador_id?: string | null
          cobro_automatico_stripe?: boolean
          codigo_interno?: string | null
          created_at?: string | null
          cuota_calculada?: number | null
          cuota_redondeada?: number | null
          empresa?: string | null
          empresa_id?: string | null
          estado?: Database["public"]["Enums"]["prestamo_estado"] | null
          fecha_primer_pago?: string | null
          fecha_registro?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"]
          gastos_legales?: number | null
          generado_por?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          id?: string
          id_prestamo?: string
          modalidad: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado: number
          monto_total_pagar?: number | null
          motivo_cancelacion?: string | null
          notas?: string | null
          num_cuotas: number
          reestructurado_de?: string | null
          ruta_id?: string | null
          tasa_interes?: number | null
          tipo_cuenta?: string
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora?: number | null
        }
        Update: {
          ancla_fecha?: string | null
          ancla_num?: number | null
          dias_ignorados?: number[]
          interes_por_dias?: boolean
          caja_id?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cliente_id?: string
          cobrador_id?: string | null
          cobro_automatico_stripe?: boolean
          codigo_interno?: string | null
          created_at?: string | null
          cuota_calculada?: number | null
          cuota_redondeada?: number | null
          empresa?: string | null
          empresa_id?: string | null
          estado?: Database["public"]["Enums"]["prestamo_estado"] | null
          fecha_primer_pago?: string | null
          fecha_registro?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"]
          gastos_legales?: number | null
          generado_por?: string | null
          gps_lat?: number | null
          gps_lng?: number | null
          id?: string
          id_prestamo?: string
          modalidad?: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado?: number
          monto_total_pagar?: number | null
          motivo_cancelacion?: string | null
          notas?: string | null
          num_cuotas?: number
          reestructurado_de?: string | null
          ruta_id?: string | null
          tasa_interes?: number | null
          tipo_cuenta?: string
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "prestamos_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prestamos_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prestamos_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prestamos_reestructurado_de_fkey"
            columns: ["reestructurado_de"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prestamos_ruta_id_fkey"
            columns: ["ruta_id"]
            isOneToOne: false
            referencedRelation: "rutas"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          activo: boolean
          bono_meta_monto: number | null
          bono_meta_objetivo: number | null
          caja_id: string | null
          comision_cobros_equipo: number | null
          comision_prestamos: number | null
          comision_tipo: string | null
          created_at: string | null
          direccion: string | null
          efectivo_en_mano: number
          empresa_id: string | null
          foto_url: string | null
          id: string
          nombre_completo: string
          porcentaje_comision: number
          telefono: string | null
        }
        Insert: {
          activo?: boolean
          bono_meta_monto?: number | null
          bono_meta_objetivo?: number | null
          caja_id?: string | null
          comision_cobros_equipo?: number | null
          comision_prestamos?: number | null
          comision_tipo?: string | null
          created_at?: string | null
          direccion?: string | null
          efectivo_en_mano?: number
          empresa_id?: string | null
          foto_url?: string | null
          id: string
          nombre_completo?: string
          porcentaje_comision?: number
          telefono?: string | null
        }
        Update: {
          activo?: boolean
          bono_meta_monto?: number | null
          bono_meta_objetivo?: number | null
          caja_id?: string | null
          comision_cobros_equipo?: number | null
          comision_prestamos?: number | null
          comision_tipo?: string | null
          created_at?: string | null
          direccion?: string | null
          efectivo_en_mano?: number
          empresa_id?: string | null
          foto_url?: string | null
          id?: string
          nombre_completo?: string
          porcentaje_comision?: number
          telefono?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      promesas_pago: {
        Row: {
          created_at: string | null
          cuota_id: string | null
          empresa_id: string | null
          fecha_prometida: string
          id: string
          monto_prometido: number
          notas: string | null
          prestamo_id: string
          status: string | null
        }
        Insert: {
          created_at?: string | null
          cuota_id?: string | null
          empresa_id?: string | null
          fecha_prometida: string
          id?: string
          monto_prometido: number
          notas?: string | null
          prestamo_id: string
          status?: string | null
        }
        Update: {
          created_at?: string | null
          cuota_id?: string | null
          empresa_id?: string | null
          fecha_prometida?: string
          id?: string
          monto_prometido?: number
          notas?: string | null
          prestamo_id?: string
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "promesas_pago_cuota_id_fkey"
            columns: ["cuota_id"]
            isOneToOne: false
            referencedRelation: "amortizacion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "promesas_pago_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "promesas_pago_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          action: string
          allowed: boolean
          created_at: string | null
          empresa_id: string | null
          id: string
          module: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Insert: {
          action: string
          allowed?: boolean
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          module: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Update: {
          action?: string
          allowed?: boolean
          created_at?: string | null
          empresa_id?: string | null
          id?: string
          module?: string
          role?: Database["public"]["Enums"]["app_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      rutas: {
        Row: {
          cobrador_id: string | null
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
        }
        Insert: {
          cobrador_id?: string | null
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre: string
        }
        Update: {
          cobrador_id?: string | null
          created_at?: string | null
          descripcion?: string | null
          empresa_id?: string | null
          id?: string
          nombre?: string
        }
        Relationships: [
          {
            foreignKeyName: "rutas_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      solicitudes_prestamo: {
        Row: {
          aprobado_por: string | null
          caja_id: string | null
          cliente_id: string
          created_at: string | null
          empresa_id: string | null
          fecha_primer_pago: string | null
          frecuencia: Database["public"]["Enums"]["frecuencia_pago"] | null
          gastos_legales: number | null
          id: string
          modalidad: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado: number
          motivo_rechazo: string | null
          notas: string | null
          num_cuotas: number
          prestamo_generado_id: string | null
          rechazado_por: string | null
          resuelto_en: string | null
          ruta_id: string | null
          solicitado_por: string | null
          status: string
          tasa_interes: number | null
          tipo_mora: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora: number | null
        }
        Insert: {
          aprobado_por?: string | null
          caja_id?: string | null
          cliente_id: string
          created_at?: string | null
          empresa_id?: string | null
          fecha_primer_pago?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"] | null
          gastos_legales?: number | null
          id?: string
          modalidad: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado: number
          motivo_rechazo?: string | null
          notas?: string | null
          num_cuotas: number
          prestamo_generado_id?: string | null
          rechazado_por?: string | null
          resuelto_en?: string | null
          ruta_id?: string | null
          solicitado_por?: string | null
          status?: string
          tasa_interes?: number | null
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora?: number | null
        }
        Update: {
          aprobado_por?: string | null
          caja_id?: string | null
          cliente_id?: string
          created_at?: string | null
          empresa_id?: string | null
          fecha_primer_pago?: string | null
          frecuencia?: Database["public"]["Enums"]["frecuencia_pago"] | null
          gastos_legales?: number | null
          id?: string
          modalidad?: Database["public"]["Enums"]["prestamo_modalidad"]
          monto_solicitado?: number
          motivo_rechazo?: string | null
          notas?: string | null
          num_cuotas?: number
          prestamo_generado_id?: string | null
          rechazado_por?: string | null
          resuelto_en?: string | null
          ruta_id?: string | null
          solicitado_por?: string | null
          status?: string
          tasa_interes?: number | null
          tipo_mora?: Database["public"]["Enums"]["tipo_mora"] | null
          valor_mora?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "solicitudes_prestamo_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "solicitudes_prestamo_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "solicitudes_prestamo_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "solicitudes_prestamo_prestamo_generado_id_fkey"
            columns: ["prestamo_generado_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "solicitudes_prestamo_ruta_id_fkey"
            columns: ["ruta_id"]
            isOneToOne: false
            referencedRelation: "rutas"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_charges_log: {
        Row: {
          cliente_id: string
          created_at: string | null
          cuota_id: string | null
          empresa_id: string
          error_mensaje: string | null
          id: string
          moneda: string
          monto: number
          prestamo_id: string
          status: string
          stripe_payment_intent_id: string | null
        }
        Insert: {
          cliente_id: string
          created_at?: string | null
          cuota_id?: string | null
          empresa_id?: string
          error_mensaje?: string | null
          id?: string
          moneda?: string
          monto: number
          prestamo_id: string
          status?: string
          stripe_payment_intent_id?: string | null
        }
        Update: {
          cliente_id?: string
          created_at?: string | null
          cuota_id?: string | null
          empresa_id?: string
          error_mensaje?: string | null
          id?: string
          moneda?: string
          monto?: number
          prestamo_id?: string
          status?: string
          stripe_payment_intent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_charges_log_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_charges_log_cuota_id_fkey"
            columns: ["cuota_id"]
            isOneToOne: false
            referencedRelation: "amortizacion"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_charges_log_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_charges_log_prestamo_id_fkey"
            columns: ["prestamo_id"]
            isOneToOne: false
            referencedRelation: "prestamos"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_connect_accounts: {
        Row: {
          charges_enabled: boolean
          created_at: string | null
          empresa_id: string
          id: string
          onboarding_complete: boolean
          payouts_enabled: boolean
          stripe_account_id: string
          updated_at: string | null
        }
        Insert: {
          charges_enabled?: boolean
          created_at?: string | null
          empresa_id?: string
          id?: string
          onboarding_complete?: boolean
          payouts_enabled?: boolean
          stripe_account_id: string
          updated_at?: string | null
        }
        Update: {
          charges_enabled?: boolean
          created_at?: string | null
          empresa_id?: string
          id?: string
          onboarding_complete?: boolean
          payouts_enabled?: boolean
          stripe_account_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_connect_accounts_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_events: {
        Row: {
          created_at: string
          event_id: string
          tipo: string | null
        }
        Insert: {
          created_at?: string
          event_id: string
          tipo?: string | null
        }
        Update: {
          created_at?: string
          event_id?: string
          tipo?: string | null
        }
        Relationships: []
      }
      stripe_payment_methods: {
        Row: {
          activo: boolean
          brand: string | null
          cliente_id: string
          created_at: string | null
          empresa_id: string
          exp_month: number | null
          exp_year: number | null
          id: string
          last4: string | null
          stripe_customer_id: string
          stripe_payment_method_id: string | null
        }
        Insert: {
          activo?: boolean
          brand?: string | null
          cliente_id: string
          created_at?: string | null
          empresa_id?: string
          exp_month?: number | null
          exp_year?: number | null
          id?: string
          last4?: string | null
          stripe_customer_id: string
          stripe_payment_method_id?: string | null
        }
        Update: {
          activo?: boolean
          brand?: string | null
          cliente_id?: string
          created_at?: string | null
          empresa_id?: string
          exp_month?: number | null
          exp_year?: number | null
          id?: string
          last4?: string | null
          stripe_customer_id?: string
          stripe_payment_method_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_payment_methods_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_payment_methods_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      supervisor_rutas: {
        Row: {
          created_at: string | null
          id: string
          ruta_id: string
          supervisor_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          ruta_id: string
          supervisor_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          ruta_id?: string
          supervisor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supervisor_rutas_ruta_id_fkey"
            columns: ["ruta_id"]
            isOneToOne: false
            referencedRelation: "rutas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supervisor_rutas_supervisor_id_fkey"
            columns: ["supervisor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      suscripciones: {
        Row: {
          actualizado_en: string | null
          card_brand: string | null
          card_last4: string | null
          creado_en: string | null
          descuento_porcentaje: number | null
          empresa_id: string
          es_manual: boolean | null
          estado: string | null
          fecha_inicio: string
          fecha_proximo_cobro: string
          fecha_vencimiento: string | null
          id: string
          notas_admin: string | null
          num_usuarios: number
          periodicidad: string | null
          plan_id: string | null
          precio_base: number
          precio_usuario_extra: number
          stripe_customer_id: string | null
          stripe_payment_method_id: string | null
          stripe_subscription_id: string | null
        }
        Insert: {
          actualizado_en?: string | null
          card_brand?: string | null
          card_last4?: string | null
          creado_en?: string | null
          descuento_porcentaje?: number | null
          empresa_id: string
          es_manual?: boolean | null
          estado?: string | null
          fecha_inicio?: string
          fecha_proximo_cobro?: string
          fecha_vencimiento?: string | null
          id?: string
          notas_admin?: string | null
          num_usuarios?: number
          periodicidad?: string | null
          plan_id?: string | null
          precio_base: number
          precio_usuario_extra?: number
          stripe_customer_id?: string | null
          stripe_payment_method_id?: string | null
          stripe_subscription_id?: string | null
        }
        Update: {
          actualizado_en?: string | null
          card_brand?: string | null
          card_last4?: string | null
          creado_en?: string | null
          descuento_porcentaje?: number | null
          empresa_id?: string
          es_manual?: boolean | null
          estado?: string | null
          fecha_inicio?: string
          fecha_proximo_cobro?: string
          fecha_vencimiento?: string | null
          id?: string
          notas_admin?: string | null
          num_usuarios?: number
          periodicidad?: string | null
          plan_id?: string | null
          precio_base?: number
          precio_usuario_extra?: number
          stripe_customer_id?: string | null
          stripe_payment_method_id?: string | null
          stripe_subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "suscripciones_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "suscripciones_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "planes"
            referencedColumns: ["id"]
          },
        ]
      }
      system_notification_templates: {
        Row: {
          created_at: string | null
          id: string
          message_template: string
          template_key: string
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          message_template: string
          template_key: string
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          message_template?: string
          template_key?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          empresa_id: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          empresa_id?: string | null
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          empresa_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      whatsapp_cola: {
        Row: {
          creado_por: string | null
          created_at: string
          empresa_id: string
          enviado_at: string | null
          estado: string
          id: string
          intentos: number
          media_nombre: string | null
          media_tipo: string | null
          media_url: string | null
          mensaje: string | null
          proximo_intento: string
          referencia_id: string | null
          telefono: string
          tipo: string
          ultimo_error: string | null
        }
        Insert: {
          creado_por?: string | null
          created_at?: string
          empresa_id: string
          enviado_at?: string | null
          estado?: string
          id?: string
          intentos?: number
          media_nombre?: string | null
          media_tipo?: string | null
          media_url?: string | null
          mensaje?: string | null
          proximo_intento?: string
          referencia_id?: string | null
          telefono: string
          tipo?: string
          ultimo_error?: string | null
        }
        Update: {
          creado_por?: string | null
          created_at?: string
          empresa_id?: string
          enviado_at?: string | null
          estado?: string
          id?: string
          intentos?: number
          media_nombre?: string | null
          media_tipo?: string | null
          media_url?: string | null
          mensaje?: string | null
          proximo_intento?: string
          referencia_id?: string | null
          telefono?: string
          tipo?: string
          ultimo_error?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_cola_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_config: {
        Row: {
          activo: boolean
          api_token: string
          api_url: string
          aviso_dia_antes: boolean
          aviso_vencido: boolean
          created_at: string | null
          empresa_id: string
          enviar_recibo_pago: boolean
          id: string
        }
        Insert: {
          activo?: boolean
          api_token?: string
          api_url?: string
          aviso_dia_antes?: boolean
          aviso_vencido?: boolean
          created_at?: string | null
          empresa_id: string
          enviar_recibo_pago?: boolean
          id?: string
        }
        Update: {
          activo?: boolean
          api_token?: string
          api_url?: string
          aviso_dia_antes?: boolean
          aviso_vencido?: boolean
          created_at?: string | null
          empresa_id?: string
          enviar_recibo_pago?: boolean
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_config_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: true
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_log: {
        Row: {
          created_at: string | null
          empresa_id: string | null
          error_detalle: string | null
          id: string
          imagen_url: string | null
          mensaje: string | null
          referencia_id: string | null
          status: string
          telefono: string
          tipo: string
        }
        Insert: {
          created_at?: string | null
          empresa_id?: string | null
          error_detalle?: string | null
          id?: string
          imagen_url?: string | null
          mensaje?: string | null
          referencia_id?: string | null
          status?: string
          telefono: string
          tipo: string
        }
        Update: {
          created_at?: string | null
          empresa_id?: string | null
          error_detalle?: string | null
          id?: string
          imagen_url?: string | null
          mensaje?: string | null
          referencia_id?: string | null
          status?: string
          telefono?: string
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_log_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_templates: {
        Row: {
          activo: boolean
          created_at: string | null
          empresa_id: string
          id: string
          mensaje: string
          nombre: string
          tipo: string
        }
        Insert: {
          activo?: boolean
          created_at?: string | null
          empresa_id: string
          id?: string
          mensaje?: string
          nombre?: string
          tipo: string
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          empresa_id?: string
          id?: string
          mensaje?: string
          nombre?: string
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_templates_empresa_id_fkey"
            columns: ["empresa_id"]
            isOneToOne: false
            referencedRelation: "empresas"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _gasto_categoria: { Args: { p_concepto: string }; Returns: string }
      _integ_ajustar_efectivo: {
        Args: { p_delta: number; p_empresa: string; p_id: string }
        Returns: undefined
      }
      _integ_check_saldo: {
        Args: {
          c: Database["public"]["Tables"]["cajas"]["Row"]
          p_monto: number
        }
        Returns: undefined
      }
      _integ_cobrador_ok: {
        Args: { p_empresa: string; p_id: string }
        Returns: boolean
      }
      _integ_empresa: { Args: never; Returns: string }
      _integ_fmt: { Args: { p: number }; Returns: string }
      _integ_insert_cuotas: {
        Args: { p_cuotas: Json; p_empresa: string; p_prestamo_id: string }
        Returns: number
      }
      _integ_insert_jsonb: {
        Args: { p_row: Json; p_table: string }
        Returns: string
      }
      _integ_lock_caja: {
        Args: { p_caja_id: string; p_empresa: string }
        Returns: {
          activo: boolean
          created_at: string | null
          descripcion: string | null
          empresa_id: string | null
          id: string
          nombre: string
          saldo_actual: number | null
        }
        SetofOptions: {
          from: "*"
          to: "cajas"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _integ_validar_refs_prestamo: {
        Args: { p: Json; p_empresa: string }
        Returns: undefined
      }
      _kardex_categoria: {
        Args: { p_concepto: string; p_tipo: string }
        Returns: string
      }
      _lead_score: {
        Args: {
          p_a_tiempo: number
          p_avg_dias: number
          p_gracia: number
          p_liquidados: number
          p_max_dias: number
          p_monto_historico: number
          p_saldo: number
          p_tarde: number
          p_total_prestamos: number
          p_totales: number
          p_vencidas: number
        }
        Returns: Record<string, unknown>
      }
      _lower_es: { Args: { p: string }; Returns: string }
      _pagos_promesa: {
        Args: {
          p_cuota_id: string
          p_emp: string
          p_fecha: string
          p_monto: number
          p_notas: string
          p_prestamo_id: string
        }
        Returns: string
      }
      _pagos_registrar_pago: {
        Args: {
          p_caja_id: string
          p_cobrador_id: string
          p_distribution: Json
          p_empresa_id: string
          p_fecha_pago: string
          p_gps_lat: number
          p_gps_lng: number
          p_metodo: string
          p_monto: number
          p_prestamo_id: string
          p_ruta_id: string
        }
        Returns: Json
      }
      actualizar_estados_prestamos: {
        Args: { p_empresa_id?: string }
        Returns: number
      }
      admin_client_errors: {
        Args: { p_desde?: string; p_limit?: number; p_offset?: number }
        Returns: Json
      }
      admin_slow_queries: {
        Args: { p_limit?: number }
        Returns: {
          calls: number
          filas: number
          mean_ms: number
          query: string
          total_ms: number
        }[]
      }
      admin_table_stats: {
        Args: never
        Returns: {
          filas: number
          filas_muertas: number
          idx_scan: number
          seq_scan: number
          tabla: string
          tamano_bytes: number
          ultimo_analyze: string
          ultimo_vacuum: string
        }[]
      }
      admin_tenant_summary: {
        Args: never
        Returns: {
          activa: boolean
          empresa_id: string
          errores_cliente_24h: number
          monto_pagos_30d: number
          nombre: string
          pagos_30d: number
          plan: string
          prestamos_activos: number
          prestamos_total: number
          stripe_conectado: boolean
          suscripcion_estado: string
          usuarios: number
          usuarios_activos: number
          wa_activo: boolean
          wa_errores_24h: number
          wa_ultimo_envio: string
          wa_ultimo_estado: string
        }[]
      }
      atendidos_semana: {
        Args: {
          p_cliente_ids?: string[]
          p_desde: string
          p_hasta: string
          p_prestamo_ids?: string[]
        }
        Returns: Json
      }
      auditoria_listado: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_search?: string
          p_tipo?: string
        }
        Returns: Json
      }
      auditoria_resumen: { Args: never; Returns: Json }
      buro_mover_creditos: {
        Args: {
          p_cantidad: number
          p_consulta_id?: string
          p_empresa_id: string
          p_nota?: string
          p_tipo: string
          p_user?: string
        }
        Returns: number
      }
      caja_detalle_stats: {
        Args: { p_caja_id: string; p_today?: string }
        Returns: Json
      }
      caja_flujo: { Args: { p_caja_id: string }; Returns: Json }
      caja_fuentes_resumen: {
        Args: { p_caja_id: string; p_fuente: string }
        Returns: Json
      }
      caja_kardex: {
        Args: {
          p_caja_id: string
          p_categoria?: string
          p_limit?: number
          p_modo?: string
          p_offset?: number
        }
        Returns: {
          balance: number
          categoria: string
          concepto: string
          created_at: string
          id: string
          monto: number
          tipo: string
        }[]
      }
      caja_kardex_resumen: {
        Args: { p_caja_id: string }
        Returns: {
          categoria: string
          entradas: number
          n: number
          salidas: number
        }[]
      }
      caja_saldos: {
        Args: { p_caja_ids: string[] }
        Returns: {
          caja_id: string
          saldo: number
        }[]
      }
      cajas_cartera_stats: { Args: never; Returns: Json }
      cancelar_prestamo: {
        Args: { p_motivo: string; p_prestamo_id: string }
        Returns: Json
      }
      clientes_ultima_visita: { Args: never; Returns: Json }
      cobrador_cartera: { Args: { p_cobrador: string }; Returns: Json }
      cobrador_cobranza: {
        Args: { p_cobrador?: string; p_desde: string; p_hasta: string }
        Returns: Json
      }
      cobrador_resumen_semanal: {
        Args: { p_cobrador?: string; p_desde: string; p_hasta: string }
        Returns: Json
      }
      cobranza_diaria: { Args: { p_fecha: string }; Returns: Json }
      cobros_equipo_total: {
        Args: { p_desde?: string; p_hasta?: string; p_supervisor_id: string }
        Returns: number
      }
      crear_prestamo: {
        Args: {
          p_cuotas: Json
          p_desembolso?: Json
          p_prestamo: Json
          p_solicitud_id?: string
        }
        Returns: Json
      }
      crm_cartera_listado: {
        Args: {
          p_filtro?: string
          p_limit?: number
          p_offset?: number
          p_search?: string
        }
        Returns: Json
      }
      cron_claim: {
        Args: { p_min_minutes: number; p_nombre: string }
        Returns: boolean
      }
      dashboard_kpis: { Args: { p_filters?: Json }; Returns: Json }
      editar_pago: {
        Args: {
          p_caja_id: string
          p_cobrador_id?: string
          p_metodo: string
          p_monto: number
          p_pago_id: string
        }
        Returns: Json
      }
      editar_prestamo: {
        Args: { p_datos: Json; p_prestamo_id: string }
        Returns: Json
      }
      estados_cuenta_listado: {
        Args: { p_limit?: number; p_offset?: number; p_search?: string }
        Returns: Json
      }
      gastos_listado: {
        Args: {
          p_categoria?: string
          p_limit?: number
          p_mes_desde?: string
          p_mes_hasta?: string
          p_offset?: number
          p_search?: string
        }
        Returns: Json
      }
      get_cobrador_by_user: {
        Args: { p_user_id: string }
        Returns: {
          id: string
        }[]
      }
      get_user_empresa_id: { Args: never; Returns: string }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_super_admin: { Args: never; Returns: boolean }
      lead_scoring_listado: {
        Args: {
          p_hoy?: string
          p_limit?: number
          p_nivel?: string
          p_offset?: number
          p_search?: string
        }
        Returns: Json
      }
      liquidar_prestamo: {
        Args: {
          p_caja_id: string
          p_cobrador_id?: string
          p_desc_interes_pct?: number
          p_desc_mora_pct?: number
          p_fecha_pago?: string
          p_gps_lat?: number
          p_gps_lng?: number
          p_modo: string
          p_monto_esperado?: number
          p_nota?: string
          p_prestamo_id: string
          p_ruta_id?: string
        }
        Returns: Json
      }
      liquidar_ruta: {
        Args: {
          p_caja_id: string
          p_cobrador_id: string
          p_concepto?: string
          p_concepto_comision?: string
          p_pago_ids: string[]
          p_periodo_hasta?: string
        }
        Returns: Json
      }
      log_client_error: {
        Args: {
          p_extra?: Json
          p_mensaje: string
          p_stack?: string
          p_url?: string
          p_user_agent?: string
          p_version?: string
        }
        Returns: undefined
      }
      mapa_puntos: {
        Args: {
          p_limit?: number
          p_max_lat?: number
          p_max_lng?: number
          p_min_lat?: number
          p_min_lng?: number
          p_search?: string
          p_tipo?: string
        }
        Returns: Json
      }
      mapa_totales: {
        Args: { p_search?: string; p_tipo?: string }
        Returns: Json
      }
      notif_emit_admins: {
        Args: {
          p_empresa_id: string
          p_link: string
          p_mensaje: string
          p_tipo: string
          p_titulo: string
        }
        Returns: undefined
      }
      pagos_listado: {
        Args: { p_filtros?: Json; p_limit?: number; p_offset?: number }
        Returns: Json
      }
      prestamos_listado: {
        Args: { p_cobrador?: string; p_ruta_ids?: string[]; p_today?: string }
        Returns: Json
      }
      prestamos_por_ruta: {
        Args: never
        Returns: {
          ruta_id: string
          total: number
        }[]
      }
      prestamos_resumen: {
        Args: { p_ids?: string[]; p_today?: string }
        Returns: {
          caja_nombre: string
          cliente_foto: string
          cliente_nombre: string
          cobrador_nombre: string
          cuotas_pagadas: number
          dias_atraso: number
          mora: number
          mora_atrasada: number
          prestamo_id: string
          proximo_vencimiento: string
          ruta_nombre: string
          saldo: number
          saldo_atrasado: number
          saldo_capital: number
          saldo_interes: number
          tiene_atraso: boolean
          ultimo_pago_fecha: string
          ultimo_pago_monto: number
        }[]
      }
      productividad_mora: {
        Args: { p_today?: string }
        Returns: {
          advisor_id: string
          clientes_morosos: number
          monto_mora: number
        }[]
      }
      promesas_resumen: { Args: never; Returns: Json }
      rebuild_amortizacion: {
        Args: { p_prestamo_id: string }
        Returns: undefined
      }
      recalcular_mora: { Args: { p_prestamo_id: string }; Returns: undefined }
      recalcular_mora_empresa: {
        Args: { p_empresa_id: string }
        Returns: undefined
      }
      reestructurar_prestamo: {
        Args: {
          p_cuotas: Json
          p_motivo?: string
          p_nuevo: Json
          p_prestamo_id: string
        }
        Returns: Json
      }
      registrar_movimiento_caja: {
        Args: {
          p_caja_id: string
          p_concepto: string
          p_monto: number
          p_tipo: string
        }
        Returns: Json
      }
      registrar_pago: {
        Args: {
          p_caja_id: string
          p_cobrador_id: string
          p_distribution?: Json
          p_empresa_id: string
          p_fecha_pago: string
          p_gps_lat?: number
          p_gps_lng?: number
          p_metodo: string
          p_monto: number
          p_prestamo_id: string
          p_registrado_por: string
          p_ruta_id: string
        }
        Returns: Json
      }
      registrar_pago_completo: {
        Args: {
          p_caja_id: string
          p_cobrador_id: string
          p_descuentos?: Json
          p_distribution?: Json
          p_empresa_id: string
          p_fecha_pago: string
          p_gps_lat?: number
          p_gps_lng?: number
          p_metodo: string
          p_monto: number
          p_prestamo_id: string
          p_registrado_por: string
          p_ruta_id: string
        }
        Returns: Json
      }
      registrar_promesa_pago: {
        Args: {
          p_cuota_id: string
          p_fecha: string
          p_monto: number
          p_notas?: string
          p_prestamo_id: string
        }
        Returns: Json
      }
      registrar_visita: {
        Args: {
          p_cliente_id: string
          p_cuota_id?: string
          p_fecha_promesa?: string
          p_monto_promesa?: number
          p_notas?: string
          p_prestamo_id: string
          p_resultado: string
        }
        Returns: Json
      }
      renovacion_candidatos: {
        Args: { p_limit?: number; p_offset?: number }
        Returns: Json
      }
      rentabilidad_resumen: { Args: never; Returns: Json }
      revertir_pago: {
        Args: { p_motivo: string; p_pago_id: string; p_user_id?: string }
        Returns: undefined
      }
      rol_actual: {
        Args: never
        Returns: Database["public"]["Enums"]["app_role"]
      }
      siguiente_id_cliente: { Args: never; Returns: string }
      switch_empresa: { Args: { p_empresa_id: string }; Returns: undefined }
      tiene_permiso: {
        Args: { p_action: string; p_module: string }
        Returns: boolean
      }
      transferir_caja: {
        Args: {
          p_concepto?: string
          p_destino: string
          p_monto: number
          p_origen: string
        }
        Returns: Json
      }
      whatsapp_cola_claim: {
        Args: { p_empresa?: string; p_limit?: number }
        Returns: {
          creado_por: string | null
          created_at: string
          empresa_id: string
          enviado_at: string | null
          estado: string
          id: string
          intentos: number
          media_nombre: string | null
          media_tipo: string | null
          media_url: string | null
          mensaje: string | null
          proximo_intento: string
          referencia_id: string | null
          telefono: string
          tipo: string
          ultimo_error: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "whatsapp_cola"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      whatsapp_cola_liberar: { Args: { p_ids: string[] }; Returns: number }
      whatsapp_cola_resultado: {
        Args: {
          p_error?: string
          p_id: string
          p_ok: boolean
          p_permanente?: boolean
        }
        Returns: string
      }
    }
    Enums: {
      app_role: "admin" | "supervisor" | "cobrador"
      cliente_estado: "Activo" | "Inactivo" | "Bloqueado" | "En mora"
      cuota_status: "Pendiente" | "Pagada" | "Parcial" | "Vencida" | "Prometida"
      documento_tipo: "DUI" | "Pasaporte" | "NIT" | "Otro" | "INE"
      estado_civil:
        | "Soltero"
        | "Casado"
        | "Unión libre"
        | "Divorciado"
        | "Viudo"
      frecuencia_pago: "diario" | "semanal" | "quincenal" | "mensual"
      metodo_pago: "Efectivo" | "Transferencia" | "Otro"
      movimiento_tipo: "entrada" | "salida"
      prestamo_estado:
        | "Activo"
        | "Al día"
        | "Vencido"
        | "Liquidado"
        | "Cancelado"
        | "Juridico"
        | "Reestructurado"
      prestamo_modalidad: "fijo" | "insolutos" | "interes"
      sexo_tipo: "Masculino" | "Femenino" | "Otro"
      situacion_laboral:
        | "Empleado"
        | "Independiente"
        | "Desempleado"
        | "Pensionado"
        | "Otro"
      tipo_cuenta:
        | "prestamo"
        | "venta_seguro"
        | "venta_producto"
        | "venta_servicio"
      tipo_mora: "porcentaje" | "fijo"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "supervisor", "cobrador"],
      cliente_estado: ["Activo", "Inactivo", "Bloqueado", "En mora"],
      cuota_status: ["Pendiente", "Pagada", "Parcial", "Vencida", "Prometida"],
      documento_tipo: ["DUI", "Pasaporte", "NIT", "Otro", "INE"],
      estado_civil: ["Soltero", "Casado", "Unión libre", "Divorciado", "Viudo"],
      frecuencia_pago: ["diario", "semanal", "quincenal", "mensual"],
      metodo_pago: ["Efectivo", "Transferencia", "Otro"],
      movimiento_tipo: ["entrada", "salida"],
      prestamo_estado: [
        "Activo",
        "Al día",
        "Vencido",
        "Liquidado",
        "Cancelado",
        "Juridico",
        "Reestructurado",
      ],
      prestamo_modalidad: ["fijo", "insolutos", "interes"],
      sexo_tipo: ["Masculino", "Femenino", "Otro"],
      situacion_laboral: [
        "Empleado",
        "Independiente",
        "Desempleado",
        "Pensionado",
        "Otro",
      ],
      tipo_cuenta: [
        "prestamo",
        "venta_seguro",
        "venta_producto",
        "venta_servicio",
      ],
      tipo_mora: ["porcentaje", "fijo"],
    },
  },
} as const
