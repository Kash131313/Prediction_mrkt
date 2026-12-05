    #[test]
    fn exact_ranges_and_related_values_are_checked_before_signing() {
        for (key, max) in [
            (59, 8),
            (61, 240),
            (26, 255),
            (30, 300),
            (31, 400),
            (54, 300),
            (55, 100),
            (56, 1024),
            (64, 1),
            (15, 1000),
        ] {
            assert!(validate(key, &max.to_string(), &[]).is_ok());
            assert!(validate(key, &(max + 1).to_string(), &[]).is_err());
        }
        let high = ConfigDependency {
            key: 2011,
            value: "0".into(),
        };
        assert!(validate(2010, &u128::MAX.to_string(), &[high]).is_ok());
        assert!(validate(
            2010,
            &(BigUint::from(u128::MAX) + BigUint::from(1u32)).to_string(),
            &[ConfigDependency {
                key: 2011,
                value: "0".into()
            }]
        )
        .is_err());
        assert!(validate(
            2010,
            "11",
            &[ConfigDependency {
                key: 2011,
                value: "10".into()
            }]
        )
        .is_err());
        assert!(validate(
            5,
            "91",
            &[ConfigDependency {
                key: 6,
                value: "10".into()
            }]
        )
        .is_err());
        for key in [23, 24, 25, 28, 29, 65, 66, 67] {
            assert!(validate(key, "10", &[]).is_err());
        }
        for value in ["", "01", "1e3", "-1", "1.5"] {
            assert!(uint(value).is_err());
        }
        assert!(
            uint(&((BigUint::from(1u32) << 256usize) - BigUint::from(1u32)).to_string()).is_ok()
        );
        assert!(uint(&(BigUint::from(1u32) << 256usize).to_string()).is_err());
    }
    #[test]
    fn changed_owner_previous_value_and_dependencies_require_a_new_review() {
        let quote = AdminConfigQuote {
            key: 2010,
            old_value: "1".into(),
            new_value: "2".into(),
            owner_pubkey: "c".repeat(64),
            dependencies: vec![ConfigDependency {
                key: 2011,
                value: "0".into(),
            }],
        };
        assert!(validate_review(&quote, &quote, &quote.owner_pubkey).is_ok());
        assert_eq!(
            validate_review(&quote, &quote, &"d".repeat(64)).unwrap_err(),
            "ADMIN_CONFIG_OWNER"
        );
        for n in 0..3 {
            let mut changed = quote.clone();
            match n {
                0 => changed.old_value = "3".into(),
                1 => changed.dependencies[0].value = "100".into(),
                _ => changed.new_value = "4".into(),
            };
            assert_eq!(
                validate_review(&changed, &quote, &quote.owner_pubkey).unwrap_err(),
                "ADMIN_CONFIG_CHANGED"
            );
        }
        let mut unchanged = quote;
        unchanged.new_value = unchanged.old_value.clone();
        assert_eq!(
            validate_review(&unchanged, &unchanged, &unchanged.owner_pubkey).unwrap_err(),
            "ADMIN_CONFIG_UNCHANGED"
        );
    }
